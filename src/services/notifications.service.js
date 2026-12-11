// CENTRALIZED NOTIFICATION SERVICE: manages delivery, history, status tracking, retries, and deduplication.
//
// Layers: routes -> controllers -> services -> db.
// Notification history is stored in Postgres (notification_history) with a bounded in-memory cache
// (NOTIFICATION_MEMORY_MAX) so serverless functions on Vercel share history across instances.
import { randomUUID } from 'node:crypto';
import {
  NOTIFICATION_CHANNEL,
  NOTIFICATION_DEDUP_WINDOW_MS,
  NOTIFICATION_ERROR_MAX_LENGTH,
  NOTIFICATION_MAX_RETRIES,
  NOTIFICATION_MEMORY_MAX,
  NOTIFICATION_RETRY_DELAY_MS,
  NOTIFICATION_STATUS,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
} from '../config/constants.js';
import { pool } from '../db/index.js';
import { HttpError } from '../utils/httpError.js';
import { maskContacts } from '../utils/mask.js';
import { sendEmail } from './email.service.js';
import { sendSms } from './sms.service.js';

// Bounded in-memory cache: id -> record (at most NOTIFICATION_MEMORY_MAX entries, oldest evicted first).
const memoryHistory = new Map();
let memoryOnlyMode = false;
let warnedDbUnavailable = false;

const toIso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

function formatRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    recipient: row.recipient,
    channel: row.channel,
    status: row.status,
    subject: row.subject ?? null,
    message: row.message ?? null,
    deduplicationKey: row.deduplication_key ?? row.deduplicationKey ?? null,
    attempts: row.attempts,
    error: row.error ?? null,
    createdAt: toIso(row.created_at ?? row.createdAt),
    sentAt: toIso(row.sent_at ?? row.sentAt),
    failedAt: toIso(row.failed_at ?? row.failedAt),
  };
}

function cacheRecord(record) {
  if (memoryHistory.has(record.id)) {
    memoryHistory.delete(record.id);
  }
  memoryHistory.set(record.id, { ...record });
  while (memoryHistory.size > NOTIFICATION_MEMORY_MAX) {
    const oldestKey = memoryHistory.keys().next().value;
    memoryHistory.delete(oldestKey);
  }
}

// Runs a query against notification_history; returns null if memory-only mode is on or DB fails.
async function historyQuery(sql, params) {
  if (memoryOnlyMode) return null;
  try {
    return await pool.query(sql, params);
  } catch {
    if (!warnedDbUnavailable) {
      warnedDbUnavailable = true;
      console.warn('notification_history is unavailable, so history is kept in memory only. Run npm run db:migrate');
    }
    return null;
  }
}

// Persists or updates a notification record in the cache and Postgres.
async function persistRecord(record) {
  const sanitized = {
    ...record,
    error: record.error ? maskContacts(record.error, NOTIFICATION_ERROR_MAX_LENGTH) : null,
  };
  cacheRecord(sanitized);

  await historyQuery(
    `INSERT INTO notification_history (id, recipient, channel, status, subject, message, deduplication_key, attempts, error, created_at, sent_at, failed_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
     ON CONFLICT (id) DO UPDATE
     SET status = EXCLUDED.status,
         attempts = EXCLUDED.attempts,
         error = EXCLUDED.error,
         sent_at = EXCLUDED.sent_at,
         failed_at = EXCLUDED.failed_at`,
    [
      sanitized.id,
      sanitized.recipient,
      sanitized.channel,
      sanitized.status,
      sanitized.subject ?? null,
      sanitized.message ?? null,
      sanitized.deduplicationKey ?? null,
      sanitized.attempts,
      sanitized.error ?? null,
      sanitized.createdAt,
      sanitized.sentAt ?? null,
      sanitized.failedAt ?? null,
    ],
  );
}

// Checks cache first, then Postgres, for an identical notification within the deduplication window.
async function findRecentDuplicate(deduplicationKey, windowMs = NOTIFICATION_DEDUP_WINDOW_MS) {
  if (!deduplicationKey) return null;
  const now = Date.now();

  for (const record of memoryHistory.values()) {
    if (record.deduplicationKey === deduplicationKey) {
      const createdTime = new Date(record.createdAt).getTime();
      if (now - createdTime <= windowMs) {
        if (record.status === NOTIFICATION_STATUS.SENT || record.status === NOTIFICATION_STATUS.PENDING) {
          return record;
        }
      }
    }
  }

  const cutoff = new Date(now - windowMs);
  const res = await historyQuery(
    `SELECT id, status, created_at
       FROM notification_history
      WHERE deduplication_key = $1
        AND status IN ($2, $3)
        AND created_at >= $4
      ORDER BY created_at DESC
      LIMIT 1`,
    [deduplicationKey, NOTIFICATION_STATUS.SENT, NOTIFICATION_STATUS.PENDING, cutoff],
  );

  if (res && res.rows[0]) {
    return {
      id: res.rows[0].id,
      status: res.rows[0].status,
      createdAt: toIso(res.rows[0].created_at),
    };
  }
  return null;
}

// Default provider router. Can be overridden in tests via the `deliver` option.
async function defaultDeliver({ channel, recipient, subject, text, html }) {
  if (channel === NOTIFICATION_CHANNEL.EMAIL) {
    return sendEmail({ to: recipient, subject, text, html });
  }
  return sendSms({ to: recipient, message: text });
}

// Dispatches a notification with deduplication, status tracking, and exponential retry.
export async function dispatchNotification({
  channel,
  recipient,
  subject = null,
  text = '',
  html = null,
  metadata = null,
  deduplicationKey = null,
  maxRetries = NOTIFICATION_MAX_RETRIES,
  retryDelayMs = NOTIFICATION_RETRY_DELAY_MS,
  deliver = defaultDeliver,
}) {
  if (!recipient) {
    return { success: false, error: 'Recipient is required' };
  }

  // 1. Prevent duplicate notifications
  const duplicate = await findRecentDuplicate(deduplicationKey);
  if (duplicate) {
    console.warn(`[notify] Duplicate notification suppressed for key '${deduplicationKey}'`);
    return {
      duplicate: true,
      suppressed: true,
      existingId: duplicate.id,
      status: duplicate.status,
    };
  }

  // 2. Track initial PENDING status in notification history
  const id = randomUUID();
  const record = {
    id,
    recipient,
    channel,
    status: NOTIFICATION_STATUS.PENDING,
    subject,
    message: text || subject || '',
    deduplicationKey,
    metadata,
    attempts: 0,
    error: null,
    createdAt: new Date().toISOString(),
    sentAt: null,
    failedAt: null,
  };

  await persistRecord(record);

  // 3. Error handling and retry mechanism
  let lastError = null;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    record.attempts = attempt;
    try {
      const res = await deliver({ channel, recipient, subject, text, html, attempt });

      if (res && res.success) {
        record.status = NOTIFICATION_STATUS.SENT;
        record.sentAt = new Date().toISOString();
        record.error = null;
        await persistRecord(record);
        return {
          success: true,
          status: record.status,
          id: record.id,
          attempts: attempt,
        };
      }

      lastError = res?.error || 'Delivery rejected by provider';
    } catch (err) {
      lastError = err.message || 'Transient network error';
    }

    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
    }
  }

  // 4. Mark permanently FAILED after retries are exhausted
  const maskedError = maskContacts(lastError, NOTIFICATION_ERROR_MAX_LENGTH);
  record.status = NOTIFICATION_STATUS.FAILED;
  record.failedAt = new Date().toISOString();
  record.error = maskedError;
  await persistRecord(record);

  console.error(`[notify] Notification ${record.id} (${channel}) permanently failed after ${maxRetries} attempts: ${maskedError}`);
  return {
    success: false,
    status: record.status,
    id: record.id,
    attempts: maxRetries,
    error: maskedError,
  };
}

// Convenience wrapper for sending email through the centralized service.
export async function dispatchEmail({
  to, subject, text, html, deduplicationKey, metadata, maxRetries, retryDelayMs, deliver,
}) {
  return dispatchNotification({
    channel: NOTIFICATION_CHANNEL.EMAIL,
    recipient: to,
    subject,
    text,
    html,
    deduplicationKey,
    metadata,
    maxRetries,
    retryDelayMs,
    deliver,
  });
}

// Convenience wrapper for sending SMS through the centralized service.
export async function dispatchSms({
  to, message, deduplicationKey, metadata, maxRetries, retryDelayMs, deliver,
}) {
  return dispatchNotification({
    channel: NOTIFICATION_CHANNEL.SMS,
    recipient: to,
    text: message,
    deduplicationKey,
    metadata,
    maxRetries,
    retryDelayMs,
    deliver,
  });
}

// Lists notification history with filtering, sorting, and pagination.
export async function listNotifications({
  status,
  channel,
  recipient,
  page = 1,
  limit = PAGE_SIZE_DEFAULT,
} = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || PAGE_SIZE_DEFAULT), PAGE_SIZE_MAX);
  const safePage = Math.max(1, Number(page) || 1);
  const offset = (safePage - 1) * safeLimit;

  const params = [];
  const where = [];
  const add = (v) => `$${params.push(v)}`;

  if (status) where.push(`status = ${add(status)}`);
  if (channel) where.push(`channel = ${add(channel)}`);
  if (recipient) where.push(`recipient ILIKE ${add(`%${recipient}%`)}`);

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countRes = await historyQuery(`SELECT count(*)::int AS total FROM notification_history ${whereSql}`, params);

  if (countRes !== null) {
    const total = countRes.rows[0]?.total || 0;
    const rowsRes = await historyQuery(
      `SELECT id, recipient, channel, status, subject, message, deduplication_key,
              attempts, error, created_at, sent_at, failed_at
         FROM notification_history ${whereSql}
        ORDER BY created_at DESC
        LIMIT ${add(safeLimit)} OFFSET ${add(offset)}`,
      params,
    );
    if (rowsRes !== null) {
      return {
        notifications: rowsRes.rows.map(formatRow),
        total,
        page: safePage,
        limit: safeLimit,
      };
    }
  }

  // Memory cache fallback
  let items = Array.from(memoryHistory.values());
  if (status) items = items.filter((n) => n.status === status);
  if (channel) items = items.filter((n) => n.channel === channel);
  if (recipient) {
    const q = recipient.toLowerCase();
    items = items.filter((n) => n.recipient?.toLowerCase().includes(q));
  }

  items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const total = items.length;
  const paginated = items.slice(offset, offset + safeLimit);

  return {
    notifications: paginated,
    total,
    page: safePage,
    limit: safeLimit,
  };
}

// Retrieves details of a specific notification by ID.
export async function getNotificationById(id) {
  const dbRes = await historyQuery(
    `SELECT id, recipient, channel, status, subject, message, deduplication_key,
            attempts, error, created_at, sent_at, failed_at
       FROM notification_history WHERE id = $1`,
    [id],
  );
  if (dbRes && dbRes.rows[0]) {
    return formatRow(dbRes.rows[0]);
  }

  const fromMemory = memoryHistory.get(id);
  if (fromMemory) return fromMemory;

  throw new HttpError(404, 'Notification not found.');
}

// Returns summary statistics of all tracked notifications.
export async function getNotificationStats() {
  const stats = {
    total: 0,
    byStatus: {
      [NOTIFICATION_STATUS.PENDING]: 0,
      [NOTIFICATION_STATUS.SENT]: 0,
      [NOTIFICATION_STATUS.FAILED]: 0,
    },
    byChannel: {
      [NOTIFICATION_CHANNEL.EMAIL]: 0,
      [NOTIFICATION_CHANNEL.SMS]: 0,
    },
  };

  const dbRes = await historyQuery(
    `SELECT status, channel, count(*)::int AS n
       FROM notification_history
      GROUP BY status, channel`,
    [],
  );

  if (dbRes !== null) {
    for (const row of dbRes.rows) {
      stats.total += row.n;
      if (stats.byStatus[row.status] !== undefined) stats.byStatus[row.status] += row.n;
      if (stats.byChannel[row.channel] !== undefined) stats.byChannel[row.channel] += row.n;
    }
    return stats;
  }

  for (const r of memoryHistory.values()) {
    stats.total += 1;
    if (stats.byStatus[r.status] !== undefined) stats.byStatus[r.status] += 1;
    if (stats.byChannel[r.channel] !== undefined) stats.byChannel[r.channel] += 1;
  }

  return stats;
}

// Retries a previously failed notification.
export async function retryNotification(id, { deliver = defaultDeliver } = {}) {
  const record = await getNotificationById(id);
  if (record.status !== NOTIFICATION_STATUS.FAILED) {
    throw new HttpError(400, 'Only failed notifications can be retried.');
  }

  record.status = NOTIFICATION_STATUS.PENDING;
  record.error = null;
  await persistRecord(record);

  let lastError = null;
  try {
    const res = await deliver({
      channel: record.channel,
      recipient: record.recipient,
      subject: record.subject,
      text: record.message,
    });

    if (res && res.success) {
      record.status = NOTIFICATION_STATUS.SENT;
      record.sentAt = new Date().toISOString();
      record.attempts = (record.attempts || 1) + 1;
      record.error = null;
      await persistRecord(record);
      return record;
    }
    lastError = res?.error || 'Delivery retry rejected by provider';
  } catch (err) {
    lastError = err.message || 'Retry network failure';
  }

  record.status = NOTIFICATION_STATUS.FAILED;
  record.failedAt = new Date().toISOString();
  record.attempts = (record.attempts || 1) + 1;
  record.error = maskContacts(lastError, NOTIFICATION_ERROR_MAX_LENGTH);
  await persistRecord(record);
  return record;
}

// Empties only the in-memory cache (the database keeps its rows).
export function clearMemoryHistory() {
  memoryHistory.clear();
}

// Switches memory-only mode on/off so unit tests never touch a shared database.
export function useMemoryStoreOnly(on = true) {
  memoryOnlyMode = Boolean(on);
}

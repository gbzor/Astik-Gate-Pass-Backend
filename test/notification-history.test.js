// Run with: npm test
// Database-backed tests for notification_history persistence, deduplication across restarts,
// error masking, and bounded in-memory cache (NOTIFICATION_MEMORY_MAX).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  NOTIFICATION_CHANNEL,
  NOTIFICATION_MEMORY_MAX,
  NOTIFICATION_STATUS,
} from '../src/config/constants.js';

const testDb = process.env.TEST_DATABASE_URL;
if (!testDb) {
  throw new Error('TEST_DATABASE_URL is not set. Add a separate, empty test database to .env (see .env.example). '
    + 'The tests erase all data, so never point it at the real database.');
}
if (testDb === process.env.DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is the same as DATABASE_URL. Use a separate test database: the tests erase all data.');
}

process.env.DATABASE_URL = testDb;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.SMTP_HOST = '';
process.env.SMS_PROVIDER = 'console';

const { pool } = await import('../src/db/index.js');
const {
  dispatchEmail,
  dispatchSms,
  listNotifications,
  getNotificationById,
  getNotificationStats,
  clearMemoryHistory,
  useMemoryStoreOnly,
} = await import('../src/services/notifications.service.js');

before(async () => {
  await pool.query(await readFile(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
  await pool.query('TRUNCATE notification_history');
  useMemoryStoreOnly(false);
  clearMemoryHistory();
});

after(async () => {
  await pool.end();
});

test('a) listNotifications, getNotificationStats, and getNotificationById read from Postgres after clearMemoryHistory()', async () => {
  const emailRes = await dispatchEmail({
    to: 'ana@gbox.adnu.edu.ph',
    subject: 'DB Persistence Test',
    text: 'Email body.',
    deduplicationKey: 'db-hist-email-1',
    deliver: async () => ({ success: true }),
  });
  const smsRes = await dispatchSms({
    to: '+639171234567',
    message: 'Astik Pass: DB persistence test.',
    deduplicationKey: 'db-hist-sms-1',
    deliver: async () => ({ success: true }),
  });

  assert.equal(emailRes.success, true);
  assert.equal(smsRes.success, true);

  // Simulate serverless restart by clearing in-memory cache
  clearMemoryHistory();

  const list = await listNotifications();
  assert.ok(list.total >= 2);
  assert.equal(typeof list.notifications[0].createdAt, 'string');

  const stats = await getNotificationStats();
  assert.ok(stats.total >= 2);
  assert.ok(stats.byStatus[NOTIFICATION_STATUS.SENT] >= 2);
  assert.ok(stats.byChannel[NOTIFICATION_CHANNEL.EMAIL] >= 1);
  assert.ok(stats.byChannel[NOTIFICATION_CHANNEL.SMS] >= 1);

  const fetched = await getNotificationById(emailRes.id);
  assert.equal(fetched.id, emailRes.id);
  assert.equal(typeof fetched.createdAt, 'string');
});

test('b) duplicate check blocks the same deduplicationKey after clearMemoryHistory()', async () => {
  const key = 'db-hist-dedup-key';
  const first = await dispatchEmail({
    to: 'faculty@adnu.edu.ph',
    subject: 'First',
    text: 'Body',
    deduplicationKey: key,
    deliver: async () => ({ success: true }),
  });
  assert.equal(first.success, true);

  // Simulate restart
  clearMemoryHistory();

  const second = await dispatchEmail({
    to: 'faculty@adnu.edu.ph',
    subject: 'First',
    text: 'Body',
    deduplicationKey: key,
    deliver: async () => ({ success: true }),
  });
  assert.equal(second.duplicate, true);
  assert.equal(second.suppressed, true);
});

test('c) failed delivery error containing email and +639 number is saved masked', async () => {
  const res = await dispatchSms({
    to: '+639171234567',
    message: 'Fail test',
    deduplicationKey: 'db-hist-fail-mask',
    maxRetries: 1,
    deliver: async () => ({
      success: false,
      error: '550 <juan.cruz@adnu.edu.ph> rejected; To +639171234567 invalid',
    }),
  });

  assert.equal(res.success, false);
  assert.equal(res.status, NOTIFICATION_STATUS.FAILED);
  assert.ok(!res.error.includes('juan.cruz@adnu.edu.ph'));
  assert.ok(!res.error.includes('+639171234567'));

  clearMemoryHistory();
  const stored = await getNotificationById(res.id);
  assert.ok(!stored.error.includes('juan.cruz@adnu.edu.ph'));
  assert.ok(!stored.error.includes('+639171234567'));
});

test('d) bounded cache never holds more than NOTIFICATION_MEMORY_MAX records', async () => {
  clearMemoryHistory();
  useMemoryStoreOnly(true);

  const totalToInsert = NOTIFICATION_MEMORY_MAX + 25;
  for (let i = 0; i < totalToInsert; i++) {
    await dispatchEmail({
      to: `user${i}@adnu.edu.ph`,
      subject: `Cache Test ${i}`,
      text: 'Body',
      deliver: async () => ({ success: true }),
    });
  }

  const inCache = await listNotifications({ limit: 100 });
  assert.equal(inCache.total, NOTIFICATION_MEMORY_MAX);
  useMemoryStoreOnly(false);
});

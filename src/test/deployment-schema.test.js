// Run with: npm test
// Checks the tables and columns added for the Vercel + Supabase deployment (see src/db/schema.sql):
// role verification and profile details on users, campus_stickers.allowed_days, notification_history,
// application_documents, revoked_tokens, rate_limit_hits, row level security, and that the schema can
// be applied again safely. Each test breaks one rule and expects the database to refuse.
//
// They ERASE every table first, so they only run against the separate TEST_DATABASE_URL.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PG_STILL_REFERENCED } from '../config/constants.js';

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

const { pool, users } = await import('../db/index.js');

const FK = '23503';
const UNIQUE = '23505';
const CHECK = '23514';
const TOO_LONG = '22001';
const BAD_UUID = '22P02';

const refuses = (code, sql, params = [], constraint) => assert.rejects(
  pool.query(sql, params),
  (err) => err.code === code && (constraint === undefined || err.constraint === constraint),
);
const refusesDelete = (sql, params = []) => assert.rejects(
  pool.query(sql, params),
  (err) => PG_STILL_REFERENCED.includes(err.code),
);
const one = async (sql, params = []) => (await pool.query(sql, params)).rows[0];

const ids = {};
let n = 0;
const base = (role, extra = {}) => {
  n += 1;
  return {
    role, firstName: 'Test', lastName: 'User', email: `deploy${n}@adnu.edu.ph`, schoolId: `D-${n}`, passwordHash: 'not-a-real-hash', ...extra,
  };
};

const newVehicle = (ownerId, plate) => pool.query(
  "INSERT INTO vehicles (owner_id, plate_number, type) VALUES ($1, $2, 'car') RETURNING id", [ownerId, plate],
).then((r) => r.rows[0].id);
const newApplication = (vehicleId, applicantId) => pool.query(
  'INSERT INTO campus_stickers (vehicle_id, applicant_id) VALUES ($1, $2) RETURNING id', [vehicleId, applicantId],
).then((r) => r.rows[0].id);

before(async () => {
  // An older test database may already hold notification_history, created at runtime without the CHECKs
  // (IF NOT EXISTS keeps an existing table). Start from the table exactly as schema.sql defines it.
  await pool.query('DROP TABLE IF EXISTS notification_history');
  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'));
  await pool.query('TRUNCATE rate_limit_hits, revoked_tokens, application_documents, notification_history, sticker_application_history, sticker_number_counters, parking_records, campus_stickers, parking_areas, vehicles, admin_accounts, users CASCADE');
  ids.admin = (await users.create(base('admin'))).id;
  ids.ana = (await users.create(base('student'))).id;
});

after(async () => {
  await pool.end();
});

// ------------------------------------------- users: role verification + profile
test('users: role_verified_by must be a real user, and is cleared if that user is deleted', async () => {
  await refuses(FK, "UPDATE users SET role_verified_by = gen_random_uuid() WHERE id = $1", [ids.ana]);
  const verifier = await users.create(base('admin'));
  const faculty = await users.create(base('faculty', { roleVerifiedAt: new Date(), roleVerifiedBy: verifier.id }));
  assert.equal(faculty.roleVerifiedBy, verifier.id);
  await pool.query('DELETE FROM users WHERE id = $1', [verifier.id]); // an admin with nothing pointing at it
  const after = await users.findById(faculty.id);
  assert.equal(after.roleVerifiedBy, null);
  assert.ok(after.roleVerifiedAt); // the date stays
});

test('users: profile fields are optional but never blank', async () => {
  for (const column of ['program', 'year_level', 'department', 'faculty_position']) {
    await refuses(CHECK, `UPDATE users SET ${column} = '   ' WHERE id = $1`, [ids.ana]);
    await pool.query(`UPDATE users SET ${column} = NULL WHERE id = $1`, [ids.ana]); // NULL is fine
  }
});

test('users: profile fields respect their length limits', async () => {
  await refuses(TOO_LONG, 'UPDATE users SET program = $2 WHERE id = $1', [ids.ana, 'x'.repeat(21)]);
  await refuses(TOO_LONG, 'UPDATE users SET year_level = $2 WHERE id = $1', [ids.ana, 'x'.repeat(11)]);
  await refuses(TOO_LONG, 'UPDATE users SET department = $2 WHERE id = $1', [ids.ana, 'x'.repeat(81)]);
  await refuses(TOO_LONG, 'UPDATE users SET faculty_position = $2 WHERE id = $1', [ids.ana, 'x'.repeat(41)]);
});

test('users: licence number is 5 to 20 capital letters, digits or dashes', async () => {
  for (const good of ['N01-23-456789', 'ABCDE', 'A'.repeat(20)]) {
    await pool.query('UPDATE users SET license_number = $2 WHERE id = $1', [ids.ana, good]);
  }
  for (const bad of ['ABCD', 'abcde', 'AB CDE', 'AB_CDE', 'A'.repeat(21)]) {
    await assert.rejects(pool.query('UPDATE users SET license_number = $2 WHERE id = $1', [ids.ana, bad]), (e) => e.code === CHECK || e.code === TOO_LONG);
  }
});

test('db/index.js: new user properties come back in camelCase and the licence is saved in capitals', async () => {
  const created = await users.create(base('student', { program: 'BSIT', yearLevel: '3rd Year' }));
  assert.equal(created.program, 'BSIT');
  assert.equal(created.yearLevel, '3rd Year');
  assert.deepEqual([created.department, created.position, created.licenseNumber, created.roleVerifiedAt, created.roleVerifiedBy], [null, null, null, null, null]);
  const faculty = await users.create(base('faculty', { department: 'College of Computer Studies', position: 'Instructor' }));
  assert.deepEqual([faculty.department, faculty.position], ['College of Computer Studies', 'Instructor']);

  const updated = await users.update(created.id, { licenseNumber: 'n01-23-456789', roleVerifiedAt: new Date('2026-01-02T03:04:05Z'), roleVerifiedBy: ids.admin });
  assert.equal(updated.licenseNumber, 'N01-23-456789');
  assert.equal(updated.roleVerifiedAt, '2026-01-02T03:04:05.000Z'); // an ISO string
  assert.equal(updated.roleVerifiedBy, ids.admin);
  assert.equal((await users.update(created.id, { licenseNumber: null })).licenseNumber, null);
  assert.equal((await users.update(created.id, { position: 'Dean', department: 'CCS', program: 'BSCS', yearLevel: '1st Year' })).position, 'Dean');
});

// --------------------------------------------- campus_stickers.allowed_days
test('campus_stickers.allowed_days: NULL (every day) or 1 to 7 days from Monday to Sunday', async () => {
  const id = await newApplication(await newVehicle(ids.ana, 'DEP 111'), ids.ana);
  const set = (value) => pool.query('UPDATE campus_stickers SET allowed_days = $2 WHERE id = $1', [id, value]);
  await set(null);
  await set([1, 3, 5]);
  await set([1, 2, 3, 4, 5, 6, 7]);
  for (const bad of [[], [0], [8], [-1], [1, 2, 3, 4, 5, 6, 7, 1]]) {
    await assert.rejects(set(bad), (e) => e.code === CHECK);
  }
  assert.deepEqual((await one('SELECT allowed_days FROM campus_stickers WHERE id = $1', [id])).allowed_days, [1, 2, 3, 4, 5, 6, 7]);
});

// --------------------------------------------------- notification_history
test('notification_history: channel email or sms, status pending, sent or failed, attempts not negative', async () => {
  const insert = (channel, status, attempts = 1) => pool.query(
    "INSERT INTO notification_history (id, recipient, channel, status, attempts) VALUES (gen_random_uuid(), 'a@b.co', $1, $2, $3)",
    [channel, status, attempts],
  );
  await insert('email', 'pending');
  await insert('sms', 'sent');
  await insert('email', 'failed', 0);
  await assert.rejects(insert('push', 'sent'), (e) => e.code === CHECK);
  await assert.rejects(insert('email', 'queued'), (e) => e.code === CHECK);
  await assert.rejects(insert('email', 'sent', -1), (e) => e.code === CHECK);
  await refuses('23502', "INSERT INTO notification_history (id, channel, status) VALUES (gen_random_uuid(), 'email', 'sent')"); // recipient is required
});

test('notification_history: has the three indexes the service uses', async () => {
  const names = (await pool.query("SELECT indexname FROM pg_indexes WHERE tablename = 'notification_history'")).rows.map((r) => r.indexname);
  for (const wanted of ['idx_notif_hist_status', 'idx_notif_hist_dedup', 'idx_notif_hist_created']) assert.ok(names.includes(wanted), wanted);
});

// ------------------------------------------------ application_documents
test('application_documents: type, file type and size are validated; one file per type per application', async () => {
  const app = await newApplication(await newVehicle(ids.ana, 'DOC 111'), ids.ana);
  const insert = (over = {}) => {
    const row = { application_id: app, type: 'school_id', storage_key: `a1/${crypto.randomUUID()}`, mime_type: 'image/png', size_bytes: 1000, uploaded_by: ids.ana, ...over };
    return pool.query(
      'INSERT INTO application_documents (application_id, type, storage_key, mime_type, size_bytes, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6)',
      [row.application_id, row.type, row.storage_key, row.mime_type, row.size_bytes, row.uploaded_by],
    );
  };
  await insert({ type: 'drivers_license', size_bytes: 4194304 }); // exactly 4 MB is the largest allowed
  await insert({ type: 'official_receipt', mime_type: 'application/pdf', size_bytes: 1 });
  await insert({ type: 'school_id', mime_type: 'image/jpeg' });
  await insert({ type: 'certificate_of_registration' });
  await assert.rejects(insert({ type: 'passport' }), (e) => e.code === CHECK);
  await assert.rejects(insert({ type: 'school_id', mime_type: 'image/gif' }), (e) => e.code === CHECK);
  await assert.rejects(insert({ type: 'school_id', mime_type: 'text/html' }), (e) => e.code === CHECK);
  await assert.rejects(insert({ type: 'school_id', size_bytes: 0 }), (e) => e.code === CHECK);
  await assert.rejects(insert({ type: 'school_id', size_bytes: 4194305 }), (e) => e.code === CHECK);
  await refuses(UNIQUE, "INSERT INTO application_documents (application_id, type, storage_key, mime_type, size_bytes, uploaded_by) VALUES ($1, 'school_id', 'b2/0ab', 'image/png', 5, $2)", [app, ids.ana], 'documents_one_per_type');
});

test('application_documents: storage_key is unique and only lowercase letters, digits, / and -', async () => {
  const app = await newApplication(await newVehicle(ids.ana, 'DOC 222'), ids.ana);
  const insert = (type, key) => pool.query(
    "INSERT INTO application_documents (application_id, type, storage_key, mime_type, size_bytes, uploaded_by) VALUES ($1, $2, $3, 'image/png', 5, $4)",
    [app, type, key, ids.ana],
  );
  await insert('school_id', `${app}/abc-123`);
  await assert.rejects(insert('drivers_license', `${app}/abc-123`), (e) => e.code === UNIQUE);
  for (const bad of ['ABC/123', '../etc/passwd', 'a b', 'a.png', '']) {
    await assert.rejects(insert('official_receipt', bad), (e) => e.code === CHECK);
  }
});

test('application_documents: needs a real application and uploader; the application can\'t be deleted while it has files', async () => {
  await refuses(FK, "INSERT INTO application_documents (application_id, type, storage_key, mime_type, size_bytes, uploaded_by) VALUES (gen_random_uuid(), 'school_id', 'c3/aa', 'image/png', 5, $1)", [ids.ana]);
  const app = await newApplication(await newVehicle(ids.ana, 'DOC 333'), ids.ana);
  await refuses(FK, "INSERT INTO application_documents (application_id, type, storage_key, mime_type, size_bytes, uploaded_by) VALUES ($1, 'school_id', 'c3/bb', 'image/png', 5, gen_random_uuid())", [app]);
  await pool.query("INSERT INTO application_documents (application_id, type, storage_key, mime_type, size_bytes, uploaded_by) VALUES ($1, 'school_id', 'c3/cc', 'image/png', 5, $2)", [app, ids.ana]);
  await refusesDelete('DELETE FROM campus_stickers WHERE id = $1', [app]);
  await refusesDelete('DELETE FROM users WHERE id = $1', [ids.ana]);
});

// ------------------------------------------------------ revoked_tokens
test('revoked_tokens: the jti is a unique UUID and the expiry is required', async () => {
  const jti = crypto.randomUUID();
  await pool.query("INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, now() + interval '1 day')", [jti]);
  await refuses(UNIQUE, "INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, now())", [jti]);
  await refuses(BAD_UUID, "INSERT INTO revoked_tokens (jti, expires_at) VALUES ('not-a-uuid', now())");
  await refuses('23502', 'INSERT INTO revoked_tokens (jti) VALUES (gen_random_uuid())');
  assert.ok((await pool.query("SELECT 1 FROM pg_indexes WHERE indexname = 'idx_revoked_tokens_expiry'")).rowCount === 1);
});

// ---------------------------------------------------- rate_limit_hits
test('rate_limit_hits: a 64-character key, hits never negative, and the table is UNLOGGED', async () => {
  const key = 'a'.repeat(64);
  await pool.query("INSERT INTO rate_limit_hits (key, hits, reset_at) VALUES ($1, 1, now() + interval '1 minute')", [key]);
  await refuses(UNIQUE, "INSERT INTO rate_limit_hits (key, hits, reset_at) VALUES ($1, 1, now())", [key]);
  await refuses(TOO_LONG, "INSERT INTO rate_limit_hits (key, hits, reset_at) VALUES ($1, 1, now())", ['b'.repeat(65)]);
  await refuses(CHECK, "INSERT INTO rate_limit_hits (key, hits, reset_at) VALUES ($1, -1, now())", ['c'.repeat(64)]);
  assert.equal((await one("SELECT relpersistence FROM pg_class WHERE relname = 'rate_limit_hits'")).relpersistence, 'u');
});

// ------------------------------------------------------------- RLS
test('row level security is ON for every table in public, and not forced (the owner still works)', async () => {
  const { rows } = await pool.query(
    "SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') ORDER BY relname");
  assert.ok(rows.length >= 13);
  for (const row of rows) {
    assert.equal(row.relrowsecurity, true, `${row.relname}: RLS should be on`);
    assert.equal(row.relforcerowsecurity, false, `${row.relname}: RLS must not be forced`);
  }
  // This test connects as the table owner, and reading still works: owners skip RLS.
  assert.ok((await one('SELECT count(*)::int AS n FROM users')).n > 0);
});

// ------------------------------------------------------ re-runnable
test('applying schema.sql again changes nothing and loses no rows', async () => {
  const sql = await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8');
  const tables = async () => (await one("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public'")).n;
  const before = { tables: await tables(), users: (await one('SELECT count(*)::int AS n FROM users')).n, gates: (await one('SELECT count(*)::int AS n FROM gates')).n };
  await pool.query(sql);
  await pool.query(sql);
  assert.deepEqual({ tables: await tables(), users: (await one('SELECT count(*)::int AS n FROM users')).n, gates: (await one('SELECT count(*)::int AS n FROM gates')).n }, before);
});

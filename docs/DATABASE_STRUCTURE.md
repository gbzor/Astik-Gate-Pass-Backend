# Database structure

PostgreSQL 13+ (Neon or Supabase). The single source of truth is `src/db/schema.sql`.
The functions the code may call are listed in `docs/DATABASE_CONTRACT.md`.

## Diagram

```mermaid
erDiagram
  users ||--o| admin_accounts : "is an admin (role = admin)"
  users ||--o{ vehicles : owns
  vehicles ||--o{ campus_stickers : "applies for"
  users ||--o{ campus_stickers : "applicant (must own the vehicle)"
  admin_accounts ||--o{ campus_stickers : reviews
  campus_stickers ||--o{ sticker_application_history : "status changes"
  admin_accounts ||--o{ sticker_application_history : "changed by"
  users ||--o{ parking_records : "driver (must own the vehicle)"
  vehicles ||--o{ parking_records : "parks"
  parking_areas ||--o{ parking_records : hosts
  gates ||--o{ parking_records : "entry and exit gate"
  campus_stickers ||--o{ parking_records : "shown at entry (optional)"
  campus_stickers ||--o{ application_documents : "4 uploaded files"
  users ||--o{ application_documents : "uploaded by"
```

`sticker_number_counters` (one row per year) is not drawn: it only feeds automatic sticker numbers. `notification_history`, `revoked_tokens` and `rate_limit_hits` are not drawn either: they have no links to other tables.

## Tables

| Table | What it holds | Key rules |
|---|---|---|
| `users` | Students, faculty, admins and guards (the login table; guards are created by an admin). Also: role verification (`role_verified_at`, `role_verified_by`), student program and year level, faculty department and `faculty_position`, driver's licence number | email unique and lowercase; school ID unique and uppercase; `contact_number` is `+639XXXXXXXXX` or empty |
| `admin_accounts` | One row per admin user | the linked user's role must be `admin`; sticker reviewers must have a row here |
| `vehicles` | Vehicles owned by users | plate unique, uppercase, 3-15 characters; type from a fixed list; `is_active` allows deactivating instead of deleting |
| `campus_stickers` | Sticker applications and the issued stickers (`allowed_days`: the days of the week the sticker may enter, `NULL` = every day) | statuses `pending`, `approved`, `rejected`, `expired`; one pending or approved per vehicle; approved needs a number and expiry; rejected needs a reason |
| `sticker_application_history` | Insert-only audit trail of status changes | filled by triggers; updates and deletes are refused |
| `sticker_number_counters` | Yearly counter behind automatic numbers like `2026-0001` | locked while counting, so numbers never repeat |
| `gates` | The 3 campus entrances (codes 1 to 3), inserted by `schema.sql` | code is 1, 2 or 3 and unique; valid latitude and longitude |
| `parking_areas` | Parking lots with location, capacity and an optional description | name unique ignoring case; capacity above 0; valid latitude and longitude; description (up to 500 characters) can be empty but never blank |
| `notification_history` | Every email and SMS sent (pending, sent or failed) | channel `email` or `sms`; status `pending`, `sent` or `failed` |
| `application_documents` | The 4 files an applicant uploads (driver's licence, official receipt, school ID, certificate of registration); the file itself is in storage | one file per type per application; PDF, JPEG or PNG; up to 4 MB |
| `revoked_tokens` | Signed-out login tokens (`jti`) until they expire, so logout works on every server copy | `jti` unique; expired rows are deleted by a daily job |
| `rate_limit_hits` | Request counts for the rate limits, shared by every server copy | `UNLOGGED`; 64-character hashed key; no IP or email stored |
| `parking_records` | Each time a vehicle enters and leaves an area, with the entry and exit gate when known | `exited_at` empty means still parked; one open record per vehicle; user must own the vehicle; a sticker must belong to that vehicle |

## How the relationships protect the data

- Deleting is blocked (`ON DELETE RESTRICT`) wherever history would be lost: a user with vehicles, a vehicle with
  stickers or parking records, and an area with parking records can't be deleted. Disable or deactivate instead.
- Combined foreign keys check ownership in the database itself, so a bad API call can't create an
  application or parking record for someone else's vehicle.
- `reviewed_by` points at `admin_accounts`, so only admins can approve or reject.

## Sticker lifecycle

```mermaid
stateDiagram-v2
  [*] --> pending: owner applies
  pending --> approved: admin approves (number and expiry set)
  pending --> rejected: admin rejects (reason required)
  approved --> expired: expires_at passes
  rejected --> [*]
  expired --> [*]
```

A rejected or expired vehicle can apply again. Every change is recorded in `sticker_application_history`.
Expiry is applied by `SELECT expire_stickers();` (run it on a schedule) and automatically when the same
vehicle submits a new application.

## Security: row level security (Supabase)

Supabase publishes every table in `public` through its own REST "Data API". The last section of `schema.sql`
turns row level security (RLS) on for every table, with no policies, and revokes the `anon` and `authenticated`
roles' privileges where those roles exist. Our API connects as the table owner, and owners skip RLS, so the API
is unaffected while the public key can no longer read or change anything. Details: `docs/DATABASE_CONTRACT.md`.

## SQL files

| File | Use |
|---|---|
| `src/db/schema.sql` | The whole schema. Safe to re-run: builds a new database, or upgrades an old one without losing data. |
| `src/db/reset.sql` | **Development only.** Drops every table and function and **deletes all data**. |
| `src/db/sample-data.js` | Fake students, faculty, vehicles, stickers and parking activity. |
| `src/db/migrate.js` | Runs `schema.sql` against `DATABASE_URL`. |

## Commands (run in the repo root)

```bash
npm run db:migrate   # build or upgrade the tables in DATABASE_URL
npm run db:sample    # add sample data (refuses NODE_ENV=production and any database that isn't on this PC)
npm test             # uses TEST_DATABASE_URL, a separate empty database; erases it first
```

Sample accounts use the password `Sample-Pass-123!`: `sample.admin@adnu.edu.ph` (admin), `guard.gate1@example.com` (guard),
`ana.reyes@gbox.adnu.edu.ph`, `ben.cruz@gbox.adnu.edu.ph`, `carla.santos@gbox.adnu.edu.ph` (students),
`miguel.delacruz@adnu.edu.ph`, `lorna.garcia@adnu.edu.ph` (faculty). They are fake: never load them into a
database with real people.

## Tests

| File | Covers |
|---|---|
| `test/db-constraints.test.js` | Every relationship, UNIQUE and CHECK rule: each test breaks one rule and expects the database to refuse |
| `test/sticker-lifecycle.test.js` | Expiry, approval history and automatic sticker numbers (including 20 simultaneous approvals) |
| `test/sample-data.test.js` | The sample data loads, covers every status and can be loaded twice safely |
| `test/deployment-schema.test.js` | The Vercel + Supabase additions: user verification and profile columns, `allowed_days`, the four new tables, row level security on, and re-running the schema |

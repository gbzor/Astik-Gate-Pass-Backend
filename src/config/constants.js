// Every fixed rule and limit the backend uses lives here, so a value is changed in one place.
// Settings that differ per machine (secrets, URLs, ports) live in .env and src/config/env.js instead.
//
// Values marked "schema.sql" must match the database rules in src/db/schema.sql (owned by the
// database developer). If one changes, ask them to change the database too.

// ─── Roles and statuses ─────────────────────────────────────────────────────────

// Who can use the system. "admin" accounts are never created by sign-up.
export const ROLE = Object.freeze({ STUDENT: 'student', FACULTY: 'faculty', ADMIN: 'admin' });
export const ROLES = Object.freeze(Object.values(ROLE)); // schema.sql

// Students and faculty: they sign up, own vehicles and apply for stickers.
export const MEMBER_ROLES = Object.freeze([ROLE.STUDENT, ROLE.FACULTY]);
// Roles a person may choose when signing up.
export const SIGNUP_ROLES = MEMBER_ROLES;

// Account status. Only "active" accounts can sign in.
export const USER_STATUS = Object.freeze({ ACTIVE: 'active', DISABLED: 'disabled' });
export const USER_STATUSES = Object.freeze(Object.values(USER_STATUS)); // schema.sql

// The two login pages. Each accepts different roles (see services/auth.service.js).
export const LOGIN_PORTAL = Object.freeze({ MEMBER: 'user', ADMIN: 'admin' });

// Campus sticker application statuses (schema.sql).
// pending -> approved -> expired, or pending -> rejected. Admins only approve or reject;
// the database sets 'expired' itself once expires_at has passed (expire_stickers()).
export const STICKER_STATUS = Object.freeze({
  PENDING: 'pending', APPROVED: 'approved', REJECTED: 'rejected', EXPIRED: 'expired',
});
export const STICKER_STATUSES = Object.freeze(Object.values(STICKER_STATUS));

// Vehicle types a user can register (schema.sql).
export const VEHICLE_TYPES = Object.freeze(['car', 'motorcycle', 'tricycle', 'van', 'other']);

// ─── Accounts and passwords ─────────────────────────────────────────────────────

// bcrypt work factor for password hashing. Higher = slower to crack (and to log in).
export const BCRYPT_COST = 12;

// New passwords: at least this long, with a letter, a number and a symbol.
export const PASSWORD_MIN_LENGTH = 8;
// bcrypt only uses the first 72 BYTES (emoji and accented letters take 2-4 bytes each),
// so longer passwords would be silently cut short. Checked in bytes, not characters.
export const PASSWORD_MAX_BYTES = 72;
// Login form only: stops huge inputs from reaching bcrypt.
export const LOGIN_PASSWORD_MAX_LENGTH = 200;

// First and last names (schema.sql: VARCHAR(60)).
export const NAME_MAX_LENGTH = 60;
export const NAME_PATTERN = /^[\p{L} .'-]+$/u;

// Longest valid email address (RFC 5321; schema.sql: VARCHAR(254)).
export const EMAIL_MAX_LENGTH = 254;

// Student ID or Employee ID (schema.sql: VARCHAR(20)). Stored in capitals.
export const SCHOOL_ID_MIN_LENGTH = 4;
export const SCHOOL_ID_MAX_LENGTH = 20;
export const SCHOOL_ID_PATTERN = /^[A-Z0-9-]+$/;

// The first admin account, created at startup from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env
// (see src/db/seed.js). Its password must be at least this long, and it gets this fixed ID.
export const SEED_ADMIN_PASSWORD_MIN_LENGTH = 12;
export const SEED_ADMIN_SCHOOL_ID = 'ADMIN-0001';

// ─── Vehicles ───────────────────────────────────────────────────────────────────

// How many vehicles one student or faculty member may register (limits spam/abuse).
export const MAX_VEHICLES_PER_USER = 5;

// Plate numbers, e.g. "ABC 1234" (schema.sql: '^[A-Z0-9 -]{3,15}$'). Stored in capitals.
export const PLATE_NUMBER_MIN_LENGTH = 3;
export const PLATE_NUMBER_MAX_LENGTH = 15;
export const PLATE_NUMBER_PATTERN = /^[A-Z0-9 -]+$/;

// Optional details such as "Toyota", "Vios" or "Pearl White" (schema.sql: VARCHAR sizes).
export const VEHICLE_MAKE_MAX_LENGTH = 40;
export const VEHICLE_MODEL_MAX_LENGTH = 40;
export const VEHICLE_COLOR_MAX_LENGTH = 30;
export const VEHICLE_DETAIL_PATTERN = /^[\p{L}\p{N} .'&/-]*$/u;

// ─── Campus stickers ────────────────────────────────────────────────────────────

// Printed on the physical sticker, e.g. "2026-0001" (schema.sql: VARCHAR(20)). Stored in capitals.
export const STICKER_NUMBER_MAX_LENGTH = 20;
export const STICKER_NUMBER_PATTERN = /^[A-Z0-9-]+$/;

// Longest validity an admin can give a sticker when approving it (about 2 school years).
export const STICKER_MAX_VALIDITY_DAYS = 730;
// Default validity duration when a sticker is approved (exactly 2 years upon approval).
export const STICKER_VALIDITY_YEARS = 2;
// How often the server marks lapsed approved stickers as 'expired' (also runs once at start).
export const STICKER_EXPIRY_JOB_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

// Reason shown to the applicant when an application is rejected.
export const REJECTION_REASON_MIN_LENGTH = 3;
export const REJECTION_REASON_MAX_LENGTH = 500;

// The campus time zone (Philippines, UTC+8). A date-only expiry means the end of that day here.
export const CAMPUS_UTC_OFFSET = '+08:00';

export const DAY_MS = 24 * 60 * 60 * 1000;

// ─── Parking ────────────────────────────────────────────────────────────────────

// Who may record a vehicle's entry and exit. Admins only for now; if a guard role is added later,
// add it here (and ask the database developer to allow it in schema.sql).
export const PARKING_RECORDER_ROLES = Object.freeze([ROLE.ADMIN]);

// A parking record is "parked" while it has no exit time, and "exited" once it has one.
// Not stored as a column: worked out from parking_records.exited_at (schema.sql).
export const PARKING_STATUS = Object.freeze({ PARKED: 'parked', EXITED: 'exited' });
export const PARKING_STATUSES = Object.freeze(Object.values(PARKING_STATUS));

// Parking area names, e.g. "Main Gate Lot" (schema.sql: VARCHAR(80), unique ignoring case).
export const PARKING_AREA_NAME_MAX_LENGTH = 80;
export const PARKING_AREA_NAME_PATTERN = /^[\p{L}\p{N} .,'()&/#-]+$/u;

// Optional text about an area, e.g. "Next to the library, 2 levels" (schema.sql: VARCHAR(500),
// NULL or not blank).
export const PARKING_AREA_DESCRIPTION_MAX_LENGTH = 500;

// Most vehicles one parking area can hold (schema.sql only requires more than 0).
// Stops typos like 50000 from making an area look endlessly free.
export const PARKING_AREA_CAPACITY_MAX = 5000;

// Map coordinates (schema.sql: NUMERIC(9,6), so 6 decimal places, about 10 cm).
export const LATITUDE_MIN = -90;
export const LATITUDE_MAX = 90;
export const LONGITUDE_MIN = -180;
export const LONGITUDE_MAX = 180;
export const COORDINATE_DECIMALS = 6;

// Fields the parking lists can be sorted by, and their default. Every name must also be in
// the matching SORTABLE map in services/parking.service.js.
export const PARKING_RECORD_SORT_FIELDS = Object.freeze(['enteredAt', 'exitedAt', 'plateNumber', 'areaName']);
export const PARKING_RECORD_SORT_DEFAULT = 'enteredAt';
export const PARKING_AREA_SORT_FIELDS = Object.freeze(['name', 'capacity', 'createdAt']);
export const PARKING_AREA_SORT_DEFAULT = 'name';

// ─── Lists, search and sorting ──────────────────────────────────────────────────

// Record lists: default and largest page size (stops one request from dumping every row).
export const PAGE_SIZE_DEFAULT = 20;
export const PAGE_SIZE_MAX = 100;
// Highest page number accepted (keeps OFFSET values sane).
export const PAGE_NUMBER_MAX = 100000;

// ?q= search text: letters, numbers and a few punctuation marks only.
export const SEARCH_TEXT_MAX_LENGTH = 100;
export const SEARCH_TEXT_PATTERN = /^[\p{L}\p{N} .@'_-]*$/u;

export const SORT_ORDERS = Object.freeze(['asc', 'desc']);
export const SORT_ORDER_DEFAULT = 'desc';

// Fields each admin list can be sorted by. Every name here must also be in the
// matching SORTABLE map in the service, which turns it into a database column.
export const USER_SORT_FIELDS = Object.freeze(['createdAt', 'lastName', 'firstName', 'email', 'schoolId']);
export const VEHICLE_SORT_FIELDS = Object.freeze(['createdAt', 'plateNumber', 'type', 'make']);
export const STICKER_SORT_FIELDS = Object.freeze(['createdAt', 'reviewedAt', 'status', 'plateNumber', 'stickerNumber', 'expiresAt']);
export const SORT_FIELD_DEFAULT = 'createdAt';

// ?from=2026-08-01&to=2026-12-31 on admin lists: the widest date range one request may ask for
// (about 5 school years), so a typo like year 20266 is refused instead of searched.
export const DATE_RANGE_MAX_DAYS = 1830;

// ─── Admin dashboard and activity feed ──────────────────────────────────────────

// Dashboard counts: "new" means created within this many days; "expiring soon" means an
// approved sticker that runs out within this many days.
export const DASHBOARD_NEW_WITHIN_DAYS = 7;
export const DASHBOARD_EXPIRING_WITHIN_DAYS = 30;

// What the recent activities feed (GET /api/admin/activities) reports. Each one is read from
// the time stamps the main tables already keep, so no extra table is needed.
export const ACTIVITY_TYPE = Object.freeze({
  USER_REGISTERED: 'user_registered', // a student or faculty member signed up
  VEHICLE_REGISTERED: 'vehicle_registered', // a vehicle was added
  STICKER_SUBMITTED: 'sticker_submitted', // a sticker application was sent
  STICKER_APPROVED: 'sticker_approved', // an admin approved it
  STICKER_REJECTED: 'sticker_rejected', // an admin rejected it
});
export const ACTIVITY_TYPES = Object.freeze(Object.values(ACTIVITY_TYPE));

// ─── HTTP and security ──────────────────────────────────────────────────────────

// Largest JSON request body accepted.
export const JSON_BODY_LIMIT = '100kb';

// HTTP methods the frontend may use across origins.
export const CORS_METHODS = Object.freeze(['GET', 'POST', 'PATCH', 'DELETE']);

// Shortest JWT_SECRET the app will start with (checked in src/config/env.js).
export const JWT_SECRET_MIN_LENGTH = 32;
// The only signing algorithm accepted, so a forged token can't pick a weaker one.
export const JWT_ALGORITHM = 'HS256';

// Login session cookie. HttpOnly is always on (see middleware/auth.js).
export const SESSION_COOKIE_NAME = 'gp_session';
export const SESSION_COOKIE_PATH = '/api';
// "strict": not sent on requests from other sites (blocks CSRF).
export const SESSION_COOKIE_SAME_SITE = 'strict';

// Rate limits. The auth limit only counts FAILED sign-ins: everyone on the campus Wi-Fi shares
// one public IP, so counting successful ones would lock the whole school out.
export const API_RATE_LIMIT = Object.freeze({ windowMs: 15 * 60 * 1000, max: 300 });
export const AUTH_RATE_LIMIT = Object.freeze({ windowMs: 15 * 60 * 1000, max: 10 });

// Postgres error codes the services turn into friendly messages.
export const PG_ERROR = Object.freeze({
  UNIQUE_VIOLATION: '23505',
  FOREIGN_KEY_VIOLATION: '23503',
  RESTRICT_VIOLATION: '23001',
});
// Deleting a row other tables still point at. Which code Postgres uses depends on the
// foreign key's ON DELETE rule: RESTRICT gives 23001, NO ACTION gives 23503.
export const PG_STILL_REFERENCED = Object.freeze([PG_ERROR.RESTRICT_VIOLATION, PG_ERROR.FOREIGN_KEY_VIOLATION]);

// ─── Database ───────────────────────────────────────────────────────────────────

// Most connections the database pool opens at once (see src/db/index.js). Keep it small: free
// Supabase and Neon plans only allow a limited number of connections in total.
export const DB_POOL_MAX_CONNECTIONS = 10;

// What an ID must look like before it is sent to a uuid column. Anything else can't match a row,
// and Postgres would answer with an error instead of "not found".
export const UUID_PATTERN = /^[0-9a-f-]{36}$/i;

// ─── Notifications ──────────────────────────────────────────────────────────

// SMS providers supported by the notification service.
export const SMS_PROVIDER = Object.freeze({
  CONSOLE: 'console',
  TWILIO: 'twilio',
  ANDROID_GATEWAY: 'android-gateway',
});
export const SMS_PROVIDERS = Object.freeze(Object.values(SMS_PROVIDER));

// Standard single-segment GSM text character limit.
export const SMS_MAX_LENGTH = 160;

// Philippine mobile number format (E.164, schema.sql: VARCHAR(13)).
export const PH_MOBILE_PATTERN = /^\+639\d{9}$/;

// Renewal notification intervals: reminders sent at 3 months and 1 month before expiry.
export const STICKER_RENEWAL_REMINDER_MONTHS = Object.freeze([3, 1]);


// ─── Notification Management ────────────────────────────────────────────────

// Notification delivery statuses.
export const NOTIFICATION_STATUS = Object.freeze({
  PENDING: 'pending',
  SENT: 'sent',
  FAILED: 'failed',
});
export const NOTIFICATION_STATUSES = Object.freeze(Object.values(NOTIFICATION_STATUS));

// Notification channels.
export const NOTIFICATION_CHANNEL = Object.freeze({
  EMAIL: 'email',
  SMS: 'sms',
});
export const NOTIFICATION_CHANNELS = Object.freeze(Object.values(NOTIFICATION_CHANNEL));

// Max delivery retry attempts for transient delivery failures.
export const NOTIFICATION_MAX_RETRIES = 3;

// Delay between retry attempts (milliseconds).
export const NOTIFICATION_RETRY_DELAY_MS = 500;

// Window within which identical notifications are suppressed as duplicates (5 minutes).
export const NOTIFICATION_DEDUP_WINDOW_MS = 5 * 60 * 1000;


// Basic email sanity pattern for runtime notification delivery validation.
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ─── Admin Notification Integration ─────────────────────────────────────────

// Target audience categories for admin announcements.
export const ANNOUNCEMENT_TARGET = Object.freeze({
  ALL: 'all',
  STUDENT: ROLE.STUDENT,
  FACULTY: ROLE.FACULTY,
  SELECTED: 'selected',
});
export const ANNOUNCEMENT_TARGETS = Object.freeze(Object.values(ANNOUNCEMENT_TARGET));

// Admin announcement validation limits.
export const ANNOUNCEMENT_TITLE_MIN_LENGTH = 3;
export const ANNOUNCEMENT_TITLE_MAX_LENGTH = 150;
export const ANNOUNCEMENT_MESSAGE_MIN_LENGTH = 5;
export const ANNOUNCEMENT_MESSAGE_MAX_LENGTH = 2000;
export const ANNOUNCEMENT_MAX_SELECTED_USERS = 100;

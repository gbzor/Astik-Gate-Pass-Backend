// SAMPLE DATA for development and demos:  npm run db:sample
//
// Adds fake students, faculty, vehicles, sticker applications, the 5 campus parking areas and some
// parking activity so the API and the campus map have something to show. Safe to run again:
// anything that already exists is skipped, nothing is deleted. It refuses to run when
// NODE_ENV=production.
//
// Every sample account uses the password below. These are fake accounts: never use this on a
// database that holds real people. From the command line it also refuses any database that isn't on this PC.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { BCRYPT_COST } from '../config/constants.js';
import { pool, users, vehicles } from './index.js';

// A fake demo password shared by every sample account. It is written here on purpose; real accounts never use it.
export const SAMPLE_PASSWORD = 'Sample-Pass-123!'; // nosemgrep

const PEOPLE = [
  { key: 'admin', role: 'admin', firstName: 'Sample', lastName: 'Admin', email: 'sample.admin@adnu.edu.ph', schoolId: 'ADMIN-SAMPLE', contactNumber: '+639170000000' },
  { key: 'ana', role: 'student', firstName: 'Ana', lastName: 'Reyes', email: 'ana.reyes@gbox.adnu.edu.ph', schoolId: '2023-10001', contactNumber: '+639170000001', program: 'BSIT', yearLevel: '3rd Year' },
  { key: 'ben', role: 'student', firstName: 'Ben', lastName: 'Cruz', email: 'ben.cruz@gbox.adnu.edu.ph', schoolId: '2023-10002', contactNumber: '+639170000002', program: 'BSIT', yearLevel: '3rd Year' },
  { key: 'carla', role: 'student', firstName: 'Carla', lastName: 'Santos', email: 'carla.santos@gbox.adnu.edu.ph', schoolId: '2022-20031', contactNumber: '+639170000003', program: 'BSIT', yearLevel: '4th Year' },
  { key: 'delacruz', role: 'faculty', firstName: 'Miguel', lastName: 'Dela Cruz', email: 'miguel.delacruz@adnu.edu.ph', schoolId: 'F-0101', contactNumber: '+639170000004', department: 'College of Computer Studies', position: 'Assistant Professor' },
  { key: 'garcia', role: 'faculty', firstName: 'Lorna', lastName: 'Garcia', email: 'lorna.garcia@adnu.edu.ph', schoolId: 'F-0102', contactNumber: '+639170000005', department: 'College of Computer Studies', position: 'Instructor' },
  // Guards may use any email; they are created by an admin and never apply for stickers.
  { key: 'guard', role: 'guard', firstName: 'Ramon', lastName: 'Bautista', email: 'guard.gate1@example.com', schoolId: 'GUARD-0001', contactNumber: '+639170000006' },
];

// plan = what happens to the vehicle's sticker application.
const VEHICLES = [
  { owner: 'ana', plateNumber: 'SAM 1001', type: 'car', make: 'Toyota', model: 'Vios', color: 'White', plan: 'approved' },
  { owner: 'ben', plateNumber: 'SAM 2002', type: 'motorcycle', make: 'Honda', model: 'Click 125', color: 'Red', plan: 'pending' },
  { owner: 'ben', plateNumber: 'SAM 2003', type: 'car', make: 'Mitsubishi', model: 'Mirage', color: 'Gray', plan: 'none', active: false },
  { owner: 'carla', plateNumber: 'SAM 3003', type: 'car', make: 'Honda', model: 'City', color: 'Black', plan: 'rejected' },
  { owner: 'delacruz', plateNumber: 'SAM 4004', type: 'van', make: 'Toyota', model: 'Hiace', color: 'Silver', plan: 'approved' },
  { owner: 'garcia', plateNumber: 'SAM 5005', type: 'car', make: 'Suzuki', model: 'Ertiga', color: 'Blue', plan: 'expired' },
];

// One parking area per campus map section. Each point is inside its section's shape
// (PARKING_SECTIONS in constants.js); the API works out the section from the location.
// Sections A and E are faculty only; B, C and D are for students. The database does not check that
// rule, so the sample parking records below follow it by hand.
const AREAS = [
  { name: 'Section A Lot', latitude: 13.6315, longitude: 123.18411, capacity: 15, description: 'Road strip south of the Alingal Building (faculty only). Sample data.' },
  { name: 'Section B Lot', latitude: 13.63174, longitude: 123.18452, capacity: 25, description: 'West road beside the soccer field (students). Sample data.' },
  { name: 'Section C Lot', latitude: 13.6313, longitude: 123.18525, capacity: 10, description: 'Parking lot beside Coko Cafe (students). Sample data.' },
  { name: 'Section D Lot', latitude: 13.6299, longitude: 123.18412, capacity: 25, description: 'Parking lot by the Dolan, Phelan and Engineering buildings (students). Sample data.' },
  { name: 'Section E Lot', latitude: 13.630408, longitude: 123.185121, capacity: 8, description: 'East road strip by the main gate (faculty only). Sample data.' },
];

async function ensureArea(data) {
  const found = await pool.query('SELECT id FROM parking_areas WHERE lower(name) = lower($1)', [data.name]);
  if (found.rows[0]) return found.rows[0].id;
  const { rows } = await pool.query(
    'INSERT INTO parking_areas (name, latitude, longitude, capacity, description) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [data.name, data.latitude, data.longitude, data.capacity, data.description],
  );
  return rows[0].id;
}

async function addApplication(vehicle, ownerId, adminId, plan) {
  const existing = await pool.query('SELECT 1 FROM campus_stickers WHERE vehicle_id = $1', [vehicle.id]);
  if (existing.rowCount > 0 || plan === 'none') return;

  // The expired sample is "applied for" 400 days ago so its expiry date can already be in the past.
  const createdAt = plan === 'expired' ? "now() - interval '400 days'" : 'now()';
  const { rows } = await pool.query(
    `INSERT INTO campus_stickers (vehicle_id, applicant_id, created_at) VALUES ($1, $2, ${createdAt}) RETURNING id`,
    [vehicle.id, ownerId],
  );
  const id = rows[0].id;
  if (plan === 'approved' || plan === 'expired') {
    // sticker_number NULL: the database assigns the next number (like 2026-0001).
    const expires = plan === 'expired' ? "now() - interval '30 days'" : "now() + interval '1 year'";
    await pool.query(
      `UPDATE campus_stickers
          SET status = 'approved', sticker_number = NULL, expires_at = ${expires},
              reviewed_by = $2, reviewed_at = now()
        WHERE id = $1`,
      [id, adminId],
    );
  } else if (plan === 'rejected') {
    await pool.query(
      `UPDATE campus_stickers
          SET status = 'rejected', rejection_reason = 'Plate number does not match the vehicle registration (sample data).',
              reviewed_by = $2, reviewed_at = now()
        WHERE id = $1`,
      [id, adminId],
    );
  }
}

// Three finished visits on the last three days (in at 7:30, out nine hours later, through the gates),
// and optionally one visit that is still going. Only for a vehicle with an approved, unexpired sticker.
async function addParkingActivity(vehicle, ownerId, areaId, gateIds, { stillParked }) {
  const existing = await pool.query('SELECT 1 FROM parking_records WHERE vehicle_id = $1', [vehicle.id]);
  if (existing.rowCount > 0) return;
  const sticker = await pool.query(
    "SELECT id FROM campus_stickers WHERE vehicle_id = $1 AND status = 'approved' AND expires_at > now()",
    [vehicle.id],
  );
  if (sticker.rowCount === 0) return;
  const stickerId = sticker.rows[0].id;
  // The 3 real gates (inserted by schema.sql). If one is missing the record simply has no gate.
  const gate = (i) => gateIds[i % gateIds.length] ?? null;

  for (const daysAgo of [3, 2, 1]) {
    await pool.query(
      `INSERT INTO parking_records (user_id, vehicle_id, parking_area_id, sticker_id, entry_gate_id, exit_gate_id, entered_at, exited_at)
       VALUES ($1, $2, $3, $4, $5, $6,
               date_trunc('day', now()) - make_interval(days => $7) + interval '7 hours 30 minutes',
               date_trunc('day', now()) - make_interval(days => $7) + interval '16 hours 30 minutes')`,
      [ownerId, vehicle.id, areaId, stickerId, gate(0), gate(daysAgo), daysAgo],
    );
  }
  if (stillParked) {
    await pool.query(
      `INSERT INTO parking_records (user_id, vehicle_id, parking_area_id, sticker_id, entry_gate_id, entered_at)
       VALUES ($1, $2, $3, $4, $5, now() - interval '2 hours')`,
      [ownerId, vehicle.id, areaId, stickerId, gate(0)],
    );
  }
}

export async function loadSampleData() {
  const passwordHash = await bcrypt.hash(SAMPLE_PASSWORD, BCRYPT_COST);

  const person = {};
  for (const data of PEOPLE) {
    person[data.key] = (await users.findByEmail(data.email))
      ?? (await users.create({ ...data, passwordHash, status: 'active' }));
  }
  // An admin confirms the role of faculty and guards (students are not checked). Unverified faculty
  // can't apply for a sticker, so the sample ones are verified here.
  for (const key of Object.keys(person)) {
    if ((person[key].role === 'faculty' || person[key].role === 'guard') && person[key].roleVerifiedAt === null) {
      person[key] = await users.update(person[key].id, { roleVerifiedAt: new Date(), roleVerifiedBy: person.admin.id });
    }
  }

  const car = {};
  for (const data of VEHICLES) {
    let vehicle = await vehicles.findByPlateNumber(data.plateNumber);
    if (!vehicle) {
      vehicle = await vehicles.create({ ownerId: person[data.owner].id, ...data });
      if (data.active === false) vehicle = await vehicles.update(vehicle.id, { isActive: false });
    }
    car[data.plateNumber] = vehicle;
    await addApplication(vehicle, person[data.owner].id, person.admin.id, data.plan);
  }
  await pool.query('SELECT expire_stickers()'); // turns the "expired" sample into status expired

  const gateIds = (await pool.query('SELECT id FROM gates ORDER BY code')).rows.map((r) => r.id);
  const areaId = {};
  for (const data of AREAS) areaId[data.name] = await ensureArea(data);

  // Ana (student) parks in Section B; Dela Cruz (faculty) parks in Section A.
  await addParkingActivity(car['SAM 1001'], person.ana.id, areaId['Section B Lot'], gateIds, { stillParked: true });
  await addParkingActivity(car['SAM 4004'], person.delacruz.id, areaId['Section A Lot'], gateIds, { stillParked: false });

  const { rows } = await pool.query(`
    SELECT (SELECT count(*)::int FROM users)           AS users,
           (SELECT count(*)::int FROM vehicles)        AS vehicles,
           (SELECT count(*)::int FROM campus_stickers) AS stickers,
           (SELECT count(*)::int FROM parking_areas)   AS parking_areas,
           (SELECT count(*)::int FROM parking_records) AS parking_records`);
  return rows[0];
}

// Runs only when started directly (npm run db:sample), not when imported by a test.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Refusing to add sample data while NODE_ENV=production.');
    }
    // Every sample account shares the password written in this file, so it must never land on the real
    // (Supabase) database. Only a database on this PC is allowed, unless it is explicitly a throwaway demo.
    const host = new URL(process.env.DATABASE_URL).hostname;
    if (!['localhost', '127.0.0.1'].includes(host) && process.env.ALLOW_SAMPLE_DATA !== 'true') {
      throw new Error(`Refusing to add sample data to ${host}: it isn't a database on this PC. If it is a throwaway demo database, run again with ALLOW_SAMPLE_DATA=true.`);
    }
    const counts = await loadSampleData();
    console.log('[db:sample] sample data ready:', counts);
    console.log(`[db:sample] sample accounts use the password: ${SAMPLE_PASSWORD}`);
  } catch (err) {
    console.error('[db:sample] failed:', err.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

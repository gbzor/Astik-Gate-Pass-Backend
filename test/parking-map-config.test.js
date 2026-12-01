// Run with: npm test (no database needed for this file).
// Checks the campus parking map settings (config/constants.js) and the sticker-scan input rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CAMPUS_GATES, CAMPUS_MAP, MEMBER_ROLES, PARKING_SECTIONS, ROLE, STICKER_QR_PREFIX,
} from '../src/config/constants.js';
import { pointInRing, sectionAt } from '../src/utils/geo.js';
import { entrySchema, exitSchema } from '../src/validators/parking.schemas.js';

const [[west, south], [east, north]] = CAMPUS_MAP.lockBounds;
const insideLock = ([lng, lat]) => lng > west && lng < east && lat > south && lat < north;

test('sections A–E exist with the agreed rules: A and E faculty only, B, C, D students', () => {
  assert.deepEqual(PARKING_SECTIONS.map((s) => s.code), ['A', 'B', 'C', 'D', 'E']);
  const rule = Object.fromEntries(PARKING_SECTIONS.map((s) => [s.code, s.allowedRoles]));
  assert.deepEqual(rule, {
    A: [ROLE.FACULTY], B: [ROLE.STUDENT], C: [ROLE.STUDENT], D: [ROLE.STUDENT], E: [ROLE.FACULTY],
  });
  for (const s of PARKING_SECTIONS) assert.ok(s.allowedRoles.every((r) => MEMBER_ROLES.includes(r)), s.code);
});

test('every shape is closed and every section, label and gate is inside the map lock', () => {
  for (const shape of [CAMPUS_MAP.boundary, ...PARKING_SECTIONS.map((s) => s.boundary)]) {
    assert.ok(shape.length >= 4);
    assert.deepEqual(shape.at(-1), shape[0], 'the first and last point must be the same');
    assert.ok(shape.every(insideLock));
  }
  for (const g of CAMPUS_GATES) assert.ok(insideLock(g.location), g.name);
  assert.ok(insideLock(CAMPUS_MAP.center));
});

test('each label point is inside its own section and in no other', () => {
  for (const s of PARKING_SECTIONS) {
    assert.equal(sectionAt(...s.labelAt)?.code, s.code, `label of ${s.code}`);
  }
});

test('sections do not overlap', () => {
  for (const a of PARKING_SECTIONS) {
    for (const b of PARKING_SECTIONS) {
      if (a === b) continue;
      const corners = a.boundary.slice(0, -1);
      assert.ok(!corners.some((p) => pointInRing(p, b.boundary)), `${a.code} has a corner inside ${b.code}`);
    }
  }
});

test('a point outside every section has no section', () => {
  assert.equal(sectionAt(123.1945, 13.6295), null); // the test lots used in parking.test.js
  assert.equal(sectionAt(...CAMPUS_GATES[0].location), null); // the main gate itself
});

test('gate scan: a QR code text or a typed sticker number both work, and only one vehicle field', () => {
  const area = '9b06a7f3-1b2c-4d5e-8f90-123456789abc';
  assert.equal(entrySchema.parse({ stickerNumber: `${STICKER_QR_PREFIX}2026-0001`, parkingAreaId: area }).stickerNumber, '2026-0001');
  assert.equal(entrySchema.parse({ stickerNumber: ' astik-sticker:2026-0002 ', parkingAreaId: area }).stickerNumber, '2026-0002');
  assert.equal(exitSchema.parse({ stickerNumber: 'fac-0042' }).stickerNumber, 'FAC-0042');

  for (const bad of [`${STICKER_QR_PREFIX}`, 'OTHER-APP:123', '<script>', 'x'.repeat(40)]) {
    assert.equal(exitSchema.safeParse({ stickerNumber: bad }).success, false, bad);
  }
  assert.equal(exitSchema.safeParse({ stickerNumber: 'S-1', plateNumber: 'ABC 1234' }).success, false);
  assert.equal(exitSchema.safeParse({}).success, false);
});

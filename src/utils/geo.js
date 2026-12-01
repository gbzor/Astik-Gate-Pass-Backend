// Small map helpers for the campus parking map. Coordinates are [longitude, latitude].
import { PARKING_SECTIONS } from '../config/constants.js';

// True when the point is inside the closed ring (ray casting). The campus is small and flat,
// so plain longitude/latitude math is accurate enough.
export function pointInRing([lng, lat], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// The parking section that contains this point, or null if it isn't inside any section.
export function sectionAt(longitude, latitude) {
  return PARKING_SECTIONS.find((s) => pointInRing([longitude, latitude], s.boundary)) ?? null;
}

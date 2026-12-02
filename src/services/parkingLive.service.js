// LIVE PARKING SERVICE: pushes section counts to every open map (Server-Sent Events).
//
// How it works:
//   - Each open map keeps ONE connection to GET /api/parking/live (no repeated requests).
//   - When a vehicle enters or exits, or an area changes, the parking service calls
//     notifyParkingChanged(). After a short pause (PARKING_LIVE.debounceMs, so a burst of
//     entries becomes one update) the counts are read ONCE and sent to every open map.
//   - The data is the same for everyone (counts only, no plates or names).
// Limits: PARKING_LIVE.maxConnections in total and maxConnectionsPerUser per account. Each
// connection ends after maxStreamMs; the browser reconnects and the session is checked again.
import { PARKING_LIVE } from '../config/constants.js';
import { HttpError } from '../utils/httpError.js';
import { sectionCounts } from './parkingMap.service.js';

const clients = new Set(); // { res, userId, timers }
let pending = null;

const send = (res, event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
const message = (sections) => ({ sections, updatedAt: new Date().toISOString() });

// The latest counts, reused for reconnecting maps (hosting proxies may cut streams every ~30 s,
// so many maps reconnect often). `version` goes up on every change, so a read that started
// before a change never overwrites newer counts.
let snapshot = null; // { data, at, version }
let version = 0;

async function currentSnapshot() {
  if (snapshot && snapshot.version === version && Date.now() - snapshot.at < PARKING_LIVE.snapshotCacheMs) {
    return snapshot.data;
  }
  const readVersion = version;
  const data = message(await sectionCounts());
  if (readVersion === version) snapshot = { data, at: Date.now(), version: readVersion };
  return data;
}

function disconnect(client) {
  if (!clients.delete(client)) return;
  clearInterval(client.timers[0]);
  clearTimeout(client.timers[1]);
  client.res.end();
}

// GET /api/parking/live: keeps the response open and streams "sections" events.
export async function openStream(req, res) {
  if (clients.size >= PARKING_LIVE.maxConnections) {
    throw new HttpError(503, 'The live map is busy right now. It will refresh by itself shortly.');
  }
  const mine = [...clients].filter((c) => c.userId === req.user.id).length;
  if (mine >= PARKING_LIVE.maxConnectionsPerUser) {
    throw new HttpError(429, 'The live map is already open in too many tabs. Close one and try again.');
  }

  // Read the first snapshot before the headers go out, so a database error is a normal JSON error.
  const first = await currentSnapshot();
  if (req.destroyed || res.writableEnded) return; // the browser left while we were reading

  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no', // tells proxies such as nginx not to hold the events back
  });
  res.flushHeaders();
  res.write(`retry: ${PARKING_LIVE.retryMs}\n\n`);
  send(res, 'sections', first);

  const client = { res, userId: req.user.id, timers: [] };
  client.timers.push(
    setInterval(() => res.write(': ping\n\n'), PARKING_LIVE.heartbeatMs),
    setTimeout(() => disconnect(client), PARKING_LIVE.maxStreamMs),
  );
  clients.add(client);
  req.on('close', () => disconnect(client));
}

// Called after anything that changes the counts. Never throws: a failed broadcast must not
// undo an entry or exit that was already saved; the next change (or reconnect) catches up.
export function notifyParkingChanged() {
  version += 1; // the cached counts are out of date now, even if no map is open
  if (pending || clients.size === 0) return;
  pending = setTimeout(async () => {
    pending = null;
    try {
      const data = await currentSnapshot();
      for (const c of clients) send(c.res, 'sections', data);
    } catch (err) {
      console.error('[parking-live] Could not send the live update:', err.message);
    }
  }, PARKING_LIVE.debounceMs);
}

// Closes every open map connection (server shutdown and tests).
export function closeAllStreams() {
  if (pending) clearTimeout(pending);
  pending = null;
  snapshot = null;
  for (const c of [...clients]) disconnect(c);
}

export const openStreamCount = () => clients.size;

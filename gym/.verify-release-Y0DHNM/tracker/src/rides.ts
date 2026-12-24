// Car rides from an iPhone Shortcut, two ways in:
//  - through the gym app (gym/convex/http.ts): each Bluetooth connect/disconnect is sent as it
//    happens, and the gym sync pulls them here (gymSync.ts). This is the main way.
//  - straight to the PC on home Wi-Fi (phone.ts), as a text log: the older way, kept working.
//
// The text log:
// Shortcuts appends a line to a text file each time the phone connects to or
// disconnects from the car's Bluetooth:
//   start 2026-12-10T07:58:12+03:00
//   end 2026-12-10T08:31:40+03:00
// and sends the whole file here when it can reach the PC (home Wi-Fi), then
// empties it. Each start→end pair becomes a "Car" entry under "commute".
// A start with no end yet is kept here, so the file can be emptied safely.

/** Bluetooth drops for a moment at lights and car washes: gaps shorter than this join two rides. */
export const JOIN_GAP_MS = 5 * 60_000;
/** Walking to the car and getting in, and parking and getting out: added before and after each ride. */
export const RIDE_PAD_MS = 5 * 60_000;
/** Shorter than this is starting the car and getting out again. */
export const MIN_RIDE_MS = 2 * 60_000;
/** Maximum ride duration, measured between the two Bluetooth events. */
const STALE_START_MS = 12 * 60 * 60_000;
const MAX_LINES = 500;

export interface Ride {
  start: number;
  end: number;
}

export interface RideLogResult {
  rides: Ride[];
  /** The start of a ride still going (or whose end hasn't arrived), or null. */
  openStart: number | null;
  /** Lines that weren't "start <time>" or "end <time>". */
  skipped: number;
}

export interface RideEvent {
  kind: 'start' | 'end';
  at: number;
}

/** Text lines ("start <time>" / "end <time>") as events, and how many lines weren't either. */
export function eventsFromLog(log: string): { events: RideEvent[]; skipped: number } {
  const events: RideEvent[] = [];
  let skipped = 0;
  for (const raw of log.split(/\r?\n/).slice(0, MAX_LINES)) {
    const line = raw.trim();
    if (!line) continue;
    const match = /^(start|end)\s+(.+)$/i.exec(line);
    const at = match ? Date.parse(match[2] as string) : NaN;
    if (!match || Number.isNaN(at)) skipped += 1;
    else events.push({ kind: (match[1] as string).toLowerCase() as RideEvent['kind'], at });
  }
  return { events, skipped };
}

/** Pairs each start with the end after it. Events may come in any order; they're sorted by time. */
export function ridesFromEvents(events: RideEvent[], openStart: number | null): { rides: Ride[]; openStart: number | null } {
  const rides: Ride[] = [];
  let open = openStart;
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    if (e.kind === 'start') {
      // Two starts in a row: the first one's end was lost.
      open = e.at;
      continue;
    }
    if (open === null || e.at <= open) continue;
    if (e.at - open <= STALE_START_MS) rides.push({ start: open, end: e.at });
    open = null;
  }
  const joined: Ride[] = [];
  for (const ride of rides) {
    const last = joined.at(-1);
    if (last && ride.start - last.end <= JOIN_GAP_MS) last.end = Math.max(last.end, ride.end);
    else joined.push({ ...ride });
  }
  return { rides: joined.filter((r) => r.end - r.start >= MIN_RIDE_MS), openStart: open };
}

export function parseRideLog(log: string, openStart: number | null): RideLogResult {
  const { events, skipped } = eventsFromLog(log);
  return { ...ridesFromEvents(events, openStart), skipped };
}

interface RideJournal {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  addEntry(entry: { start: number; end: number; label: string; category: string | null }, now?: number): unknown;
  /** Stretches an entry with this label that ended at most gapMs before start to end instead; false when there's none. */
  joinEntry?(label: string, start: number, end: number, gapMs: number): boolean;
}

const OPEN_KEY = 'rides.openStart';

export const RIDE_LABEL = 'Car';
export const RIDE_CATEGORY = 'commute';

/** Saves the rides in a set of events. The same events twice add nothing new. */
export function recordRideEvents(journal: RideJournal, events: RideEvent[], now = Date.now(), through = now): { added: number; open: boolean } {
  const stored = journal.get(OPEN_KEY);
  // Match delayed ends first. The time the PC woke up says nothing about ride duration.
  const result = ridesFromEvents(events, typeof stored === 'number' ? stored : null);
  if (result.openStart !== null && through - result.openStart > STALE_START_MS) result.openStart = null;
  for (const ride of result.rides) {
    const start = ride.start - RIDE_PAD_MS;
    const end = ride.end + RIDE_PAD_MS;
    // Padded rides that overlap (a stop under ten minutes) become one entry.
    if (!journal.joinEntry?.(RIDE_LABEL, start, end, 0)) journal.addEntry({ start, end, label: RIDE_LABEL, category: RIDE_CATEGORY }, now);
  }
  journal.set(OPEN_KEY, result.openStart);
  return { added: result.rides.length, open: result.openStart !== null };
}

/** Saves the rides in a log from the PC Shortcut route (phone.ts). */
export function recordRides(journal: RideJournal, log: string, now = Date.now()): { added: number; open: boolean; skipped: number } {
  const { events, skipped } = eventsFromLog(log);
  return { ...recordRideEvents(journal, events, now), skipped };
}

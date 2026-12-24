// Exchange workout changes nightly at 23:55 local time. Rides and app events
// keep their own daytime schedule. Both use gym-sync.json in the data folder:
//
//   { "url": "https://your-deployment.convex.cloud", "syncKey": "the SYNC_KEY you set in Convex" }
//
// Safe to repeat: the plan goes up only the first time (after that the phone owns plans),
// PC workouts are matched by their id, and workouts logged on the phone are only touched by
// corrections you make to them here (sendSetFixes).
// Workouts logged on the phone come back down first (pullFromGym), under the phone's own
// ids (100,000,000 and up), so they show here and the PC's suggestions count them.
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { dayKey } from './planner.ts';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Logger } from './logger.ts';
import type { RideEvent } from './rides.ts';
import { recordRideEvents } from './rides.ts';
import type { AppEvent } from './phoneApps.ts';
import { recordAppEvents } from './phoneApps.ts';
import type { SetFix } from './setFixes.ts';
import { applyWorkoutFix, fixesFrom, PHONE_IDS_FROM, SET_FIXES_KEY } from './setFixes.ts';

export const GYM_SYNC_FILE = 'gym-sync.json';

export interface GymTarget {
  url: string;
  syncKey: string;
}

/** Where to sync to, from gym-sync.json in the data folder; null when there's no file. */
export function loadGymTarget(dir: string): GymTarget | null {
  const file = join(dir, GYM_SYNC_FILE);
  if (!existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
  }
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const url = r['url'];
  const syncKey = r['syncKey'];
  if (typeof url !== 'string' || !/^https?:\/\/[^\s/]+/.test(url)) throw new Error(`${file}: "url" must be the Convex deployment URL (https://….convex.cloud)`);
  if (typeof syncKey !== 'string' || syncKey.length < 20) throw new Error(`${file}: "syncKey" must be the SYNC_KEY set in Convex (20 characters or more)`);
  return { url: url.replace(/\/+$/, ''), syncKey };
}

/** The rest timer's first length: from the plan's note ("rest 2–3 min"), else by the kind of lift. */
export function restFrom(name: string, note: string | null, laterSlot: boolean): number {
  const m = /rest\s+(\d+(?:\.\d+)?)(?:\s*[–-]\s*(\d+(?:\.\d+)?))?\s*min/i.exec(note ?? '');
  if (m) {
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    return Math.round(((a + b) / 2) * 60);
  }
  return /^barbell/i.test(name) && !laterSlot ? 150 : 90;
}

type Row = Record<string, unknown>;

/** Ids the gym app gives what's logged there start here; below it is the PC's own. */
export const GYM_FIRST_NUM = PHONE_IDS_FROM;
/** The settings row holding the last phone change already pulled (ms). */
export const GYM_PULLED_KEY = 'gym.pulledUntil';
/** The time slot a session finished on the phone is logged as. */
export const GYM_SLOT_LABEL = 'Gym training';
export const GYM_SLOT_CATEGORY = 'exercise';

/** Everything the gym app gets from the PC, read from the database without changing it. */
export function collectForGym(dbFile: string) {
  const db = new Database(dbFile, { readonly: true, fileMustExist: true });
  try {
    const all = (sql: string) => db.prepare(sql).all() as Row[];
    const goals = all('SELECT plan_exercise_id AS id, day, weight_kg AS weight FROM exercise_goals ORDER BY day');
    const exercises = all('SELECT * FROM plan_exercises ORDER BY day_id, position, id').map((r) => {
      let aliases: string[] = [];
      try {
        const parsed = JSON.parse(String(r['aliases'])) as unknown;
        if (Array.isArray(parsed)) aliases = parsed.filter((a): a is string => typeof a === 'string');
      } catch {
        // A broken list is no aliases.
      }
      const laterSlot = r['later_slot'] === 1;
      const note = (r['note'] as string | null) ?? null;
      return {
        num: r['id'] as number, dayNum: r['day_id'] as number, position: r['position'] as number, name: r['name'] as string, aliases,
        sets: r['sets'] as number, repMin: r['rep_min'] as number, repMax: r['rep_max'] as number, step: r['step_kg'] as number,
        laterSlot, perHand: r['per_hand'] === 1, perSide: r['per_side'] === 1, bodyweight: r['bodyweight'] === 1, note, active: r['active'] === 1,
        restSeconds: restFrom(r['name'] as string, note, laterSlot),
        goals: goals.filter((g) => g['id'] === r['id']).map((g) => ({ day: g['day'] as string, weight: g['weight'] as number })),
      };
    });
    const height = db.prepare("SELECT value FROM settings WHERE key = 'training.heightCm'").get() as { value: string } | undefined;
    const plan = {
      days: all('SELECT id, name, position, note FROM plan_days').map((d) => ({ num: d['id'], name: d['name'], position: d['position'], note: d['note'] ?? null })),
      exercises,
      checkpoints: all('SELECT day, label FROM checkpoints'),
      bodyGoals: all('SELECT day, weight_kg AS weight, lean_kg AS lean FROM body_goals'),
      weighIns: all('SELECT * FROM weigh_ins').map((w) => ({ day: w['day'], weight: w['weight_kg'], bodyFat: w['body_fat_pct'] ?? null, waist: w['waist_cm'] ?? null, note: w['note'] ?? null, at: w['updated_ms'] })),
      settings: height ? [{ key: 'training.heightCm', value: JSON.parse(height.value) as unknown }] : [],
    };

    const sets = all('SELECT * FROM workout_sets ORDER BY workout_id, position, set_no, id');
    const logs = all('SELECT * FROM exercise_logs ORDER BY workout_id, exercise');
    const workouts = all(`SELECT * FROM workouts WHERE id < ${GYM_FIRST_NUM} ORDER BY id`).map((w) => ({
      num: w['id'] as number, day: w['day'] as string, start: (w['start_ms'] as number | null) ?? null,
      end: w['finished'] && typeof w['start_ms'] === 'number' && typeof w['minutes'] === 'number'
        ? w['start_ms'] + Math.round(w['minutes'] * 60000) : null, name: w['name'] as string,
      kind: w['kind'] as string, minutes: (w['minutes'] as number | null) ?? null, calories: (w['calories'] as number | null) ?? null,
      note: (w['note'] as string | null) ?? null, source: w['source'] as string, externalId: (w['external_id'] as string | null) ?? null,
      planDayNum: (w['plan_day_id'] as number | null) ?? null,
      sets: sets.filter((s) => s['workout_id'] === w['id']).map((s) => ({
        num: s['id'] as number, exercise: s['exercise'] as string, position: s['position'] as number, setNo: s['set_no'] as number,
        reps: (s['reps'] as number | null) ?? null, weight: (s['weight_kg'] as number | null) ?? null, rpe: (s['rpe'] as number | null) ?? null,
        seconds: (s['seconds'] as number | null) ?? null, distance: (s['distance_m'] as number | null) ?? null, flag: (s['flag'] as string | null) ?? null, at: (s['logged_ms'] as number | null) ?? null,
      })),
      logs: logs.filter((l) => l['workout_id'] === w['id']).map((l) => ({ exercise: l['exercise'] as string, formReset: l['form_reset'] === 1, note: (l['note'] as string | null) ?? null })),
      createdAt: w['created_ms'] as number, updatedAt: w['created_ms'] as number, origin: 'pc' as const,
    }));
    return { plan, workouts };
  } finally {
    db.close();
  }
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** One Convex mutation over its plain HTTP API, so رقيب needs no Convex package. */
export async function convexMutation(target: GymTarget, path: string, args: Record<string, unknown>, fetchImpl: Fetch = fetch): Promise<unknown> {
  const response = await fetchImpl(`${target.url}/api/mutation`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, args: { key: target.syncKey, ...args }, format: 'json' }),
  });
  let body: { status?: string; value?: unknown; errorMessage?: string } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    // Not JSON: reported below by its status.
  }
  if (body.status === 'success') return body.value;
  throw new Error(body.errorMessage ?? `Convex answered ${response.status}`);
}

/** One Convex query over its plain HTTP API. */
export async function convexQuery(target: GymTarget, path: string, args: Record<string, unknown>, fetchImpl: Fetch = fetch): Promise<unknown> {
  const response = await fetchImpl(`${target.url}/api/query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, args: { key: target.syncKey, ...args }, format: 'json' }),
  });
  let body: { status?: string; value?: unknown; errorMessage?: string } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    // Not JSON: reported below by its status.
  }
  if (body.status === 'success') return body.value;
  throw new Error(body.errorMessage ?? `Convex answered ${response.status}`);
}

/** A workout as the gym app's changedSince returns it. */
export interface GymWorkout {
  num: number; day: string; start: number | null; end: number | null; name: string; kind: string;
  minutes: number | null; calories: number | null; note: string | null; source: string; externalId: string | null;
  planDayNum: number | null; createdAt: number; updatedAt: number; origin: string; deleted?: boolean;
  sets: { num: number; exercise: string; position: number; setNo: number; reps: number | null; weight: number | null; rpe: number | null; seconds: number | null; distance: number | null; flag: string | null; at: number | null }[];
  logs: { exercise: string; formReset: boolean; note: string | null }[];
}

/**
 * Writes phone workouts into the database: new and changed ones replace what's here, deleted ones go.
 * A session finished on the phone (a start and a finish) is also logged as a time slot, Gym training,
 * tied to the workout: syncing again moves it, deleting the workout removes it. One you already
 * logged by hand as exercise over that time is left as it is, and no second one is added.
 */
export function applyGymWorkouts(dbFile: string, workouts: GymWorkout[]): { saved: number; removed: number; until: number | null } {
  const db = new Database(dbFile, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  try {
    let saved = 0;
    let removed = 0;
    let until: number | null = null;
    const drop = (id: number) => {
      db.prepare('DELETE FROM workout_sets WHERE workout_id = ?').run(id);
      db.prepare('DELETE FROM exercise_logs WHERE workout_id = ?').run(id);
      return db.prepare('DELETE FROM workouts WHERE id = ?').run(id).changes;
    };
    const addWorkout = db.prepare(`INSERT INTO workouts (id, day, start_ms, name, kind, minutes, calories, note, source, external_id, created_ms, plan_day_id)
      VALUES (@id, @day, @start, @name, @kind, @minutes, @calories, @note, @source, @externalId, @createdAt, @planDayNum)`);
    const addSet = db.prepare(`INSERT INTO workout_sets (id, workout_id, position, exercise, set_no, reps, weight_kg, rpe, seconds, distance_m, flag, logged_ms)
      VALUES (@num, @workout, @position, @exercise, @setNo, @reps, @weight, @rpe, @seconds, @distance, @flag, @at)`);
    const addLog = db.prepare('INSERT OR REPLACE INTO exercise_logs (workout_id, exercise, form_reset, note) VALUES (?, ?, ?, ?)');
    const slotOf = db.prepare('SELECT id FROM entries WHERE workout_id = ?');
    const moveSlot = db.prepare('UPDATE entries SET start_ms = ?, end_ms = ? WHERE id = ?');
    const loggedByHand = db.prepare('SELECT 1 FROM entries WHERE workout_id IS NULL AND category = ? AND start_ms < ? AND end_ms > ? LIMIT 1');
    const addSlot = db.prepare('INSERT INTO entries (start_ms, end_ms, label, category, created_ms, workout_id) VALUES (?, ?, ?, ?, ?, ?)');
    const standIn = db.prepare('SELECT id FROM plan_days WHERE name = ? AND alternative_to IS NOT NULL');
    const dropSlot = db.prepare('DELETE FROM entries WHERE workout_id = ?');
    const logSlot = (w: GymWorkout) => {
      if (w.start === null || w.end === null || w.end <= w.start) return; // not finished yet
      const slot = slotOf.get(w.num) as { id: number } | undefined;
      if (slot) moveSlot.run(w.start, w.end, slot.id);
      else if (!loggedByHand.get(GYM_SLOT_CATEGORY, w.end, w.start)) addSlot.run(w.start, w.end, GYM_SLOT_LABEL, GYM_SLOT_CATEGORY, Date.now(), w.num);
    };
    const deleted = db.prepare('SELECT 1 FROM deleted_workouts WHERE id = ?');
    const dropHeart = db.prepare('DELETE FROM workout_heart WHERE workout_id = ?');
    db.transaction(() => {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SET_FIXES_KEY) as { value: string } | undefined;
      const fixes = fixesFrom(row ? JSON.parse(row.value) : null);
      for (const sent of workouts) {
        // Corrections made here that the phone hasn't taken yet still hold.
        const fix = fixes.find((f) => f.workoutId === sent.num);
        const w = fix && !sent.deleted ? applyWorkoutFix(sent, fix) : sent;
        until = Math.max(until ?? 0, w.updatedAt);
        // Only the phone's own ids: a PC workout is never overwritten from there.
        if (w.num < GYM_FIRST_NUM || deleted.get(w.num)) continue;
        if (w.deleted) {
          removed += drop(w.num);
          dropSlot.run(w.num);
          dropHeart.run(w.num);
          continue;
        }
        drop(w.num);
        // Minutes from the start and finish, when the phone didn't give any.
        const minutes = w.minutes ?? (w.start !== null && w.end !== null && w.end > w.start ? Math.round((w.end - w.start) / 60_000) : null);
        // A stand-in day (Lower B · Football) was made on each side with its own id: same name, same day.
        const planDayNum = w.planDayNum !== null && w.planDayNum >= GYM_FIRST_NUM ? ((standIn.get(w.name) as { id: number } | undefined)?.id ?? w.planDayNum) : w.planDayNum;
        addWorkout.run({ ...w, planDayNum, id: w.num, minutes, externalId: null, source: 'gym' });
        for (const s of w.sets) addSet.run({ ...s, workout: w.num });
        for (const l of w.logs) addLog.run(w.num, l.exercise, l.formReset ? 1 : 0, l.note);
        logSlot(w);
        saved++;
      }
      if (until !== null) db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(GYM_PULLED_KEY, JSON.stringify(until));
    }).immediate();
    return { saved, removed, until };
  } finally {
    db.close();
  }
}

/** The phone may be offline or still running an older deployment. Retry only unacknowledged deletions. */
export async function sendWorkoutDeletions(dbFile: string, target: GymTarget, options: { fetch?: Fetch } = {}): Promise<number> {
  const db = new Database(dbFile, { fileMustExist: true });
  try {
    const pending = db.prepare('SELECT id AS num, created_ms AS createdAt FROM deleted_workouts WHERE acknowledged = 0 ORDER BY id')
      .all() as { num: number; createdAt: number }[];
    const ack = db.prepare('UPDATE deleted_workouts SET acknowledged = 1 WHERE id = ? AND created_ms = ?');
    let count = 0;
    for (let i = 0; i < pending.length; i += 40) {
      const deletions = pending.slice(i, i + 40);
      const result = await convexMutation(target, 'sync:deleteWorkouts', { deletions }, options.fetch);
      if (!Array.isArray(result)) throw new Error('Gym did not acknowledge workout deletions');
      db.transaction(() => {
        for (const d of deletions) if (result.includes(d.num)) count += ack.run(d.num, d.createdAt).changes;
      }).immediate();
    }
    if (count !== pending.length) throw new Error('Workout identity mismatch during gym sync');
    return count;
  } finally {
    db.close();
  }
}

/** Corrections made here to workouts logged on the phone, sent up; they wait here until it takes them. */
export async function sendSetFixes(dbFile: string, target: GymTarget, options: { fetch?: Fetch } = {}): Promise<number> {
  const read = (db: Database.Database): SetFix[] => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SET_FIXES_KEY) as { value: string } | undefined;
    return fixesFrom(row ? JSON.parse(row.value) : null);
  };
  let db = new Database(dbFile, { readonly: true, fileMustExist: true });
  let fixes: SetFix[];
  try {
    fixes = read(db);
  } finally {
    db.close();
  }
  if (!fixes.length) return 0;
  await convexMutation(target, 'sync:fixSets', { fixes }, options.fetch);
  // Keep what was corrected again while these were on their way.
  const sent = new Set(fixes.map((f) => JSON.stringify(f)));
  db = new Database(dbFile, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  try {
    db.transaction(() => {
      const left = read(db).filter((f) => !sent.has(JSON.stringify(f)));
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(SET_FIXES_KEY, JSON.stringify(left));
    }).immediate();
  } finally {
    db.close();
  }
  return fixes.length;
}

function pulledUntil(dbFile: string): number {
  const db = new Database(dbFile, { readonly: true, fileMustExist: true });
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(GYM_PULLED_KEY) as { value: string } | undefined;
    const n = row ? Number(JSON.parse(row.value)) : 0;
    return Number.isFinite(n) ? n : 0;
  } finally {
    db.close();
  }
}

/** Fetches what was logged or changed on the phone since the last pull, and saves it here. */
export async function pullFromGym(dbFile: string, target: GymTarget, options: { fetch?: Fetch } = {}): Promise<{ saved: number; removed: number }> {
  let since = pulledUntil(dbFile);
  let saved = 0;
  let removed = 0;
  for (;;) {
    const rows = (await convexQuery(target, 'sync:changedSince', { since }, options.fetch)) as GymWorkout[];
    const r = applyGymWorkouts(dbFile, rows);
    saved += r.saved;
    removed += r.removed;
    // changedSince returns at most 200, so ask again while it's full.
    if (rows.length < 200 || r.until === null || r.until <= since) break;
    since = r.until;
  }
  return { saved, removed };
}

/** The settings row holding the last ride event already pulled (its receivedAt, ms). */
export const RIDES_PULLED_KEY = 'rides.pulledUntil';

/** A ride event as the gym app's ridesSince returns it. */
export interface GymRideEvent extends RideEvent {
  receivedAt: number;
}

/** The settings and entries a ride or app pull needs, on an open database. */
function settingsJournal(db: Database.Database, now: number) {
    const getSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
    const setSetting = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    const same = db.prepare('SELECT 1 FROM entries WHERE start_ms = ? AND end_ms = ? AND label = ? LIMIT 1');
    const add = db.prepare('INSERT INTO entries (start_ms, end_ms, label, category, created_ms) VALUES (?, ?, ?, ?, ?)');
    // The entry just before, or one this overlaps (padded car rides can).
    const justBefore = db.prepare('SELECT id, end_ms FROM entries WHERE label = ? AND end_ms >= ? AND start_ms < ? ORDER BY end_ms DESC LIMIT 1');
    const stretch = db.prepare('UPDATE entries SET end_ms = ? WHERE id = ?');
    const journal = {
      get(key: string): unknown {
        const row = getSetting.get(key) as { value: string } | undefined;
        try {
          return row ? JSON.parse(row.value) : undefined;
        } catch {
          return undefined;
        }
      },
      set: (key: string, value: unknown) => void setSetting.run(key, JSON.stringify(value)),
      addEntry(e: { start: number; end: number; label: string; category: string | null }, at = now) {
        if (!same.get(e.start, e.end, e.label)) add.run(e.start, e.end, e.label, e.category, at);
      },
      joinEntry(label: string, start: number, end: number, gapMs: number): boolean {
        const row = justBefore.get(label, start - gapMs, start) as { id: number; end_ms: number } | undefined;
        if (!row) return false;
        if (end > row.end_ms) stretch.run(end, row.id);
        return true;
      },
    };
    return journal;
}

/** Saves one pull's events in one transaction and moves its cursor (receivedAt) on. */
function applyPulled<E extends { receivedAt: number }>(dbFile: string, events: E[], cursorKey: string, record: (journal: ReturnType<typeof settingsJournal>, events: E[]) => number, now: number): { added: number; until: number | null } {
  const db = new Database(dbFile, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  try {
    const journal = settingsJournal(db, now);
    let until: number | null = null;
    let added = 0;
    db.transaction(() => {
      for (const e of events) until = Math.max(until ?? 0, e.receivedAt);
      added = record(journal, events);
      if (until !== null) journal.set(cursorKey, until);
    })();
    return { added, until };
  } finally {
    db.close();
  }
}

// The phone can send events up to three days late (gym/convex/rides.ts).
// A later page can still contain an end that old. An empty page advances no cursor.
function eventsThrough(rows: readonly { receivedAt: number }[]): number {
  return rows.reduce((last, row) => Math.max(last, row.receivedAt), 0) - 3 * 86_400_000;
}

/** Turns ride events from the gym app into Car entries here; the same events twice add nothing. */
export function applyRideEvents(dbFile: string, events: GymRideEvent[], now = Date.now()): { added: number; until: number | null } {
  return applyPulled(dbFile, events, RIDES_PULLED_KEY, (j, es) => recordRideEvents(j, es, now, eventsThrough(es)).added, now);
}

/** The settings row holding the last app event already pulled (its receivedAt, ms). */
export const APPS_PULLED_KEY = 'phoneApps.pulledUntil';

export interface GymAppEvent extends AppEvent {
  receivedAt: number;
}

/** Turns app open/close events from the gym app into "Phone: <app>" entries here. */
export function applyAppEvents(dbFile: string, events: GymAppEvent[], now = Date.now()): { added: number; until: number | null } {
  return applyPulled(dbFile, events, APPS_PULLED_KEY, (j, es) => recordAppEvents(j, es, now, eventsThrough(es)).added, now);
}

function cursorOf(dbFile: string, key: string): number {
  const db = new Database(dbFile, { readonly: true, fileMustExist: true });
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    const n = row ? Number(JSON.parse(row.value)) : 0;
    return Number.isFinite(n) ? n : 0;
  } finally {
    db.close();
  }
}

/** Fetches car-ride events the iPhone sent to the gym app since the last pull, and saves the rides. */
export async function pullRidesFromGym(dbFile: string, target: GymTarget, options: { fetch?: Fetch } = {}): Promise<number> {
  let since = cursorOf(dbFile, RIDES_PULLED_KEY);
  let added = 0;
  for (;;) {
    const rows = (await convexQuery(target, 'rides:ridesSince', { since }, options.fetch)) as GymRideEvent[];
    const r = applyRideEvents(dbFile, rows);
    added += r.added;
    if (rows.length < 500 || r.until === null || r.until <= since) break;
    since = r.until;
  }
  return added;
}

/** Fetches app opens and closes the iPhone sent to the gym app since the last pull, and saves the sessions. */
export async function pullAppsFromGym(dbFile: string, target: GymTarget, options: { fetch?: Fetch } = {}): Promise<number> {
  let since = cursorOf(dbFile, APPS_PULLED_KEY);
  let added = 0;
  for (;;) {
    const rows = (await convexQuery(target, 'rides:appsSince', { since }, options.fetch)) as GymAppEvent[];
    const r = applyAppEvents(dbFile, rows);
    added += r.added;
    if (rows.length < 1000 || r.until === null || r.until <= since) break;
    since = r.until;
  }
  return added;
}

export interface GymSyncResult {
  /** Car rides made from what the iPhone sent; null when the gym app has no rides yet (not deployed). */
  rides: number | null;
  /** Phone app sessions made from what the iPhone sent; null when the gym app can't send them. */
  apps: number | null;
  /** Corrected workouts sent to the phone; null when it couldn't take them yet. */
  fixes: number | null;
  pulled: number;
  removed: number;
  planPushed: boolean;
  /** Count sent for comparison this run, including retries. */
  workouts: number;
  added: number;
  updated: number;
}

type SyncOptions = { replacePlan?: boolean; full?: boolean; fetch?: Fetch; eventsOnly?: boolean };
const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Keep acknowledgements separate for each deployment. Never store a key in sync state.
function syncState<T>(file: string, target: GymTarget, name: string, fallback: T, write?: T): T {
  const db = new Database(file, { fileMustExist: true, readonly: write === undefined });
  const key = 'gym.' + name + '.' + fingerprint(target.url);
  try {
    db.pragma('busy_timeout = 5000');
    if (write !== undefined) {
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(write));
      return write;
    }
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    return row ? JSON.parse(row.value) as T : fallback;
  } finally {
    db.close();
  }
}

export async function pushToGym(dbFile: string, target: GymTarget, options: SyncOptions = {}): Promise<GymSyncResult> {
  // Rides and screen time stay current independently of the nightly workout exchange.
  const rides = await pullRidesFromGym(dbFile, target, options).catch(() => null);
  const apps = await pullAppsFromGym(dbFile, target, options).catch(() => null);
  if (options.eventsOnly) return { rides, apps, fixes: 0, pulled: 0, removed: 0, planPushed: false, workouts: 0, added: 0, updated: 0 };
  // Corrections go first, so the pull brings them back. An older gym app can't take them: they wait.
  const deletions = await sendWorkoutDeletions(dbFile, target, options).catch(() => null);
  const corrections = await sendSetFixes(dbFile, target, options).catch(() => null);
  const fixes = deletions === null || corrections === null ? null : deletions + corrections;
  const { saved: pulled, removed } = await pullFromGym(dbFile, target, options);
  const { plan, workouts } = collectForGym(dbFile);
  const sent = syncState<Record<string, string>>(dbFile, target, 'sent.v1', {});
  const save = () => syncState(dbFile, target, 'sent.v1', {}, sent);
  const planHash = fingerprint(plan);
  let planPushed = false;
  if (options.full || options.replacePlan || sent['plan'] !== planHash) {
    const result = await convexMutation(target, 'sync:pushPlan', { ...plan, replacePlan: options.replacePlan ?? false }, options.fetch) as { planPushed: boolean };
    planPushed = result.planPushed;
    sent['plan'] = planHash;
    save();
  }
  const hashes = new Map(workouts.map(w => [w.num, fingerprint(w)]));
  const pending = workouts.filter(w => options.full || hashes.get(w.num) !== sent[w.num]);
  let added = 0;
  let updated = 0;
  for (let i = 0; i < pending.length; i += 40) {
    const batch = pending.slice(i, i + 40);
    const r = (await convexMutation(target, 'sync:pushWorkouts', { workouts: batch }, options.fetch)) as { added: number; updated: number };
    added += r.added;
    updated += r.updated;
    for (const w of batch) sent[w.num] = hashes.get(w.num)!;
    save();
  }
  return { fixes, rides, apps, pulled, removed, planPushed, workouts: pending.length, added, updated };
}

/** How often opening the window may sync again: often enough to be current, not on every click. */
export const GYM_SYNC_GAP_MS = 5 * 60_000;
/** Independent cadence for ride and app imports. */
export const GYM_PULL_EVERY_MS = 30 * 60_000;

/** Most recent local 23:55. Calendar arithmetic works over DST transitions. */
export function workoutSlot(at: number): string {
  const d = new Date(at);
  d.setHours(23, 55, 0, 0);
  if (d.getTime() > at) d.setDate(d.getDate() - 1);
  return dayKey(d.getTime());
}

export function gymSyncer(dbFile: string, dir: string, logger: Logger, now: () => number = Date.now, push: typeof pushToGym = pushToGym) {
  let running = false;
  let lastStart = -Infinity;
  let lastAttempt = -Infinity;
  let lastSlot = '';
  let deployment = '';
  let warned = false;
  return (why: string): Promise<void> | null => {
    if (running) return null;
    const at = now();
    const slot = workoutSlot(at);
    const eventsDue = at - lastStart >= (why === 'timer' ? GYM_PULL_EVERY_MS : GYM_SYNC_GAP_MS);
    const canRetry = at - lastAttempt >= GYM_SYNC_GAP_MS;
    if (!eventsDue && (slot <= lastSlot || !canRetry)) return null;
    let target: GymTarget;
    try {
      const configured = loadGymTarget(dir);
      if (!configured) return null;
      target = configured;
      if (deployment !== target.url) {
        // On first installation wait until tonight. Later restarts catch a missed night once.
        lastSlot = syncState(dbFile, target, 'lastNight', '');
        if (!lastSlot && slot < dayKey(at)) lastSlot = syncState(dbFile, target, 'lastNight', '', slot);
        deployment = target.url;
      }
    } catch (error) {
      if (!warned) logger.error('Gym sync is off', error);
      warned = true;
      return null;
    }
    const nightly = slot > lastSlot && canRetry;
    if (!nightly && !eventsDue) return null;
    warned = false;
    running = true;
    lastStart = at;
    if (nightly) lastAttempt = at;
    const label = nightly ? 'nightly ' + slot : 'phone events, ' + why;
    return push(dbFile, target, { eventsOnly: !nightly }).then((r) => {
      if (nightly && r.fixes !== null) lastSlot = syncState(dbFile, target, 'lastNight', '', slot);
      const detail = nightly ? `${r.pulled} from phone, ${r.removed} removed, ${r.workouts} sent, ${r.added} added, ${r.updated} changed, ${r.fixes ?? 'pending'} corrections, ` : '';
      logger.info(`Gym sync (${label}): ${detail}${r.rides ?? 'unavailable'} rides, ${r.apps ?? 'unavailable'} phone sessions`);
    }).catch((error: unknown) => logger.error(`Gym sync (${label}) failed`, error)).finally(() => {
      running = false;
    });
  };
}

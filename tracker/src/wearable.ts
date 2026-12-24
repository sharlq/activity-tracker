// What the band measured, as رقيب keeps it: each day's calories burned, steps, resting heart
// rate, HRV and time in heart-rate zones; the band's own exercise sessions; its sleep; and the
// heart rate and calories over each workout logged here. googleHealth.ts fills these tables;
// the window reads them through buildHeart.
import type Database from 'better-sqlite3';
import type { HrSeries } from './heartZones.ts';
import { parseSeries, sliceSeries } from './heartZones.ts';
import { nextPcId } from './setFixes.ts';

/** Seconds in each heart-rate zone, as Google Health names them. */
export interface Zones {
  light: number;
  moderate: number;
  vigorous: number;
  peak: number;
}
export const ZONE_NAMES = ['light', 'moderate', 'vigorous', 'peak'] as const;
export type ZoneName = (typeof ZONE_NAMES)[number];

export interface WearableDay {
  day: string;
  totalKcal: number | null;
  activeKcal: number | null;
  steps: number | null;
  restingHr: number | null;
  hrvMs: number | null;
  zones: Zones | null;
  /** Heart rate through the day, a minute at a time; undefined leaves what was saved. */
  series?: HrSeries | null;
}

export interface WearableSession {
  id: string;
  day: string;
  start: number;
  end: number;
  /** Google's exercise type: RUNNING, WEIGHTLIFTING, SOCCER… */
  type: string | null;
  name: string | null;
  /** Time moving, pauses left out. */
  activeSeconds: number | null;
  kcal: number | null;
  avgHr: number | null;
  zoneMinutes: number | null;
  zones: Zones | null;
  /** Heart rate through the session, a few seconds at a time; undefined keeps what was saved. */
  series?: HrSeries | null;
}

export interface WearableSleep {
  id: string;
  /** The day you woke up on. */
  day: string;
  start: number;
  end: number;
  asleepMin: number | null;
  awakeMin: number | null;
  lightMin: number | null;
  deepMin: number | null;
  remMin: number | null;
  main: boolean;
  /** From going to bed to getting up (asleep and awake). */
  inBedMin: number | null;
  toFallAsleepMin: number | null;
  afterWakeMin: number | null;
  /** Times you woke up (the awake stages), and shorter stirrings the band counts apart. */
  awakenings: number | null;
  shortAwakenings: number | null;
  /** The night stage by stage, in order; null when the band only knows asleep or not. */
  stages: SleepStage[] | null;
  /** The band has finished working the night out; until then it may still change. */
  processed: boolean;
}

export const SLEEP_STAGES = ['awake', 'rem', 'light', 'deep', 'asleep', 'restless'] as const;
export type SleepStageName = (typeof SLEEP_STAGES)[number];
export interface SleepStage {
  start: number;
  end: number;
  stage: SleepStageName;
}

/** The band's sleep with your heart rate while you slept, from the day's minute-by-minute series. */
export interface SleepDetail extends WearableSleep {
  avgHr: number | null;
  lowHr: number | null;
}

/** Heart rate and calories over the time of one workout logged here. */
export interface WorkoutHeart {
  workoutId: number;
  start: number;
  end: number;
  totalKcal: number | null;
  activeKcal: number | null;
  avgHr: number | null;
  maxHr: number | null;
  zones: Zones | null;
  /** Heart rate through the workout, a few seconds at a time. */
  series?: HrSeries | null;
}

/** The bpm each zone starts at, from the band's latest daily zones. */
export type ZoneBounds = Partial<Record<ZoneName, { min: number; max: number }>>;

export const ZONE_BOUNDS_KEY = 'wearable.zoneBounds';

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function zonesFrom(r: Row): Zones | null {
  const z = ZONE_NAMES.map((n) => num(r[`zone_${n}_s`]));
  if (z.every((v) => v === null)) return null;
  return { light: z[0] ?? 0, moderate: z[1] ?? 0, vigorous: z[2] ?? 0, peak: z[3] ?? 0 };
}
const zoneParams = (z: Zones | null) => ({ zl: z?.light ?? null, zm: z?.moderate ?? null, zv: z?.vigorous ?? null, zp: z?.peak ?? null });
const seriesParam = (s: HrSeries | null | undefined) => (s ? JSON.stringify(s) : null);

const dayFrom = (r: Row): WearableDay => ({
  day: r['day'] as string,
  totalKcal: num(r['total_kcal']),
  activeKcal: num(r['active_kcal']),
  steps: num(r['steps']),
  restingHr: num(r['resting_hr']),
  hrvMs: num(r['hrv_ms']),
  zones: zonesFrom(r),
  series: parseSeries(r['hr_series']),
});

const sessionFrom = (r: Row): WearableSession => ({
  id: r['id'] as string,
  day: r['day'] as string,
  start: r['start_ms'] as number,
  end: r['end_ms'] as number,
  type: (r['type'] as string | null) ?? null,
  name: (r['name'] as string | null) ?? null,
  activeSeconds: num(r['active_s']),
  kcal: num(r['kcal']),
  avgHr: num(r['avg_hr']),
  zoneMinutes: num(r['zone_minutes']),
  zones: zonesFrom(r),
  series: parseSeries(r['hr_series']),
});

const sleepFrom = (r: Row): WearableSleep => ({
  id: r['id'] as string,
  day: r['day'] as string,
  start: r['start_ms'] as number,
  end: r['end_ms'] as number,
  asleepMin: num(r['asleep_min']),
  awakeMin: num(r['awake_min']),
  lightMin: num(r['light_min']),
  deepMin: num(r['deep_min']),
  remMin: num(r['rem_min']),
  main: r['main'] === 1,
  inBedMin: num(r['in_bed_min']),
  toFallAsleepMin: num(r['to_fall_asleep_min']),
  afterWakeMin: num(r['after_wake_min']),
  awakenings: num(r['awakenings']),
  shortAwakenings: num(r['short_awakenings']),
  stages: parseStages(r['stages']),
  processed: r['processed'] !== 0,
});

/** Stages are kept as [start, end, stage] triples. */
function parseStages(text: unknown): SleepStage[] | null {
  if (typeof text !== 'string') return null;
  try {
    const list = JSON.parse(text) as unknown;
    if (!Array.isArray(list)) return null;
    return list
      .filter((x): x is [number, number, SleepStageName] => Array.isArray(x) && typeof x[0] === 'number' && typeof x[1] === 'number' && SLEEP_STAGES.includes(x[2]))
      .map(([start, end, stage]) => ({ start, end, stage }));
  } catch {
    return null;
  }
}
const stagesParam = (stages: SleepStage[] | null) => (stages ? JSON.stringify(stages.map((x) => [x.start, x.end, x.stage])) : null);

const heartFrom = (r: Row): WorkoutHeart => ({
  workoutId: r['workout_id'] as number,
  start: r['start_ms'] as number,
  end: r['end_ms'] as number,
  totalKcal: num(r['total_kcal']),
  activeKcal: num(r['active_kcal']),
  avgHr: num(r['avg_hr']),
  maxHr: num(r['max_hr']),
  zones: zonesFrom(r),
  series: parseSeries(r['hr_series']),
});

/** A workout logged here that has a start and a length, so the band's heart rate can be read over it. */
export interface TimedWorkout {
  id: number;
  day: string;
  start: number;
  end: number;
}

export class WearableStore {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
  }

  /** Saves days; a value left null keeps what was there (that part of the sync failed). */
  saveDays(days: readonly WearableDay[], now = Date.now()): void {
    const stmt = this.db.prepare(`
      INSERT INTO wearable_days (day, total_kcal, active_kcal, steps, resting_hr, hrv_ms, zone_light_s, zone_moderate_s, zone_vigorous_s, zone_peak_s, hr_series, updated_ms)
      VALUES (@day, @totalKcal, @activeKcal, @steps, @restingHr, @hrvMs, @zl, @zm, @zv, @zp, @series, @now)
      ON CONFLICT (day) DO UPDATE SET
        total_kcal = COALESCE(excluded.total_kcal, total_kcal), active_kcal = COALESCE(excluded.active_kcal, active_kcal),
        steps = COALESCE(excluded.steps, steps), resting_hr = COALESCE(excluded.resting_hr, resting_hr), hrv_ms = COALESCE(excluded.hrv_ms, hrv_ms),
        zone_light_s = COALESCE(excluded.zone_light_s, zone_light_s), zone_moderate_s = COALESCE(excluded.zone_moderate_s, zone_moderate_s),
        zone_vigorous_s = COALESCE(excluded.zone_vigorous_s, zone_vigorous_s), zone_peak_s = COALESCE(excluded.zone_peak_s, zone_peak_s),
        hr_series = COALESCE(excluded.hr_series, hr_series), updated_ms = excluded.updated_ms`);
    this.db.transaction(() => {
      for (const d of days) stmt.run({ day: d.day, totalKcal: d.totalKcal, activeKcal: d.activeKcal, steps: d.steps, restingHr: d.restingHr, hrvMs: d.hrvMs, ...zoneParams(d.zones), series: seriesParam(d.series), now });
    })();
  }

  /** The band's sessions for these days, replacing what was saved for them (one deleted there goes here too). */
  replaceSessions(from: string, to: string, sessions: readonly WearableSession[], now = Date.now()): void {
    const insert = this.db.prepare(`
      INSERT OR REPLACE INTO wearable_sessions (id, day, start_ms, end_ms, type, name, active_s, kcal, avg_hr, zone_minutes, zone_light_s, zone_moderate_s, zone_vigorous_s, zone_peak_s, hr_series, updated_ms)
      VALUES (@id, @day, @start, @end, @type, @name, @activeSeconds, @kcal, @avgHr, @zoneMinutes, @zl, @zm, @zv, @zp, @series, @now)`);
    this.db.transaction(() => {
      // A session's heart rate is read once it has settled; syncing again without it keeps it.
      const kept = new Map((this.db.prepare('SELECT id, hr_series FROM wearable_sessions WHERE day BETWEEN ? AND ?').all(from, to) as Row[]).map((r) => [r['id'] as string, r['hr_series'] as string | null]));
      this.db.prepare('DELETE FROM wearable_sessions WHERE day BETWEEN ? AND ?').run(from, to);
      for (const s of sessions) insert.run({ ...s, ...zoneParams(s.zones), series: s.series === undefined ? (kept.get(s.id) ?? null) : seriesParam(s.series), now });
    })();
  }

  /** The band's sleep that ended on these days, replacing what was saved for them. */
  replaceSleep(from: string, to: string, sleeps: readonly WearableSleep[], now = Date.now()): void {
    const insert = this.db.prepare(`
      INSERT OR REPLACE INTO wearable_sleep (id, day, start_ms, end_ms, asleep_min, awake_min, light_min, deep_min, rem_min, main,
        in_bed_min, to_fall_asleep_min, after_wake_min, awakenings, short_awakenings, stages, processed, updated_ms)
      VALUES (@id, @day, @start, @end, @asleepMin, @awakeMin, @lightMin, @deepMin, @remMin, @main,
        @inBedMin, @toFallAsleepMin, @afterWakeMin, @awakenings, @shortAwakenings, @stages, @processed, @now)`);
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM wearable_sleep WHERE day BETWEEN ? AND ?').run(from, to);
      for (const s of sleeps) insert.run({ ...s, main: s.main ? 1 : 0, stages: stagesParam(s.stages), processed: s.processed ? 1 : 0, now });
    })();
  }

  /**
   * Logs each finished night (and nap) from the band as a Sleep entry, so the day's sleep and
   * timeline have it without you logging it. Each is logged once: a night you already logged
   * yourself is left alone, and one you delete stays deleted. If the band later moves the
   * times, the entry moves with it, unless you changed the entry. Returns how many it logged.
   */
  logSleepEntries(sleeps: readonly WearableSleep[], now = Date.now()): number {
    const seen = this.db.prepare('SELECT entry_id, start_ms, end_ms FROM wearable_sleep_logged WHERE sleep_id = ?');
    const mark = this.db.prepare('INSERT OR REPLACE INTO wearable_sleep_logged (sleep_id, entry_id, start_ms, end_ms, logged_ms) VALUES (?, ?, ?, ?, ?)');
    const yours = this.db.prepare("SELECT 1 FROM entries WHERE category = 'sleep' AND start_ms < ? AND end_ms > ? LIMIT 1");
    const entry = this.db.prepare('SELECT start_ms, end_ms, category FROM entries WHERE id = ?');
    const add = this.db.prepare("INSERT INTO entries (start_ms, end_ms, label, category, created_ms) VALUES (?, ?, 'Sleep', 'sleep', ?)");
    const move = this.db.prepare('UPDATE entries SET start_ms = ?, end_ms = ? WHERE id = ?');
    let logged = 0;
    this.db.transaction(() => {
      for (const s of sleeps) {
        if (!s.processed || s.end > now || s.end <= s.start) continue;
        const before = seen.get(s.id) as Row | undefined;
        if (before) {
          const id = before['entry_id'] as number | null;
          if (id === null || (before['start_ms'] === s.start && before['end_ms'] === s.end)) continue;
          const e = entry.get(id) as Row | undefined;
          // Moved only while it's still what رقيب logged.
          if (e && e['category'] === 'sleep' && e['start_ms'] === before['start_ms'] && e['end_ms'] === before['end_ms']) {
            move.run(s.start, s.end, id);
            mark.run(s.id, id, s.start, s.end, now);
          }
          continue;
        }
        if (yours.get(s.end, s.start)) {
          mark.run(s.id, null, s.start, s.end, now);
          continue;
        }
        const { lastInsertRowid } = add.run(s.start, s.end, now);
        mark.run(s.id, Number(lastInsertRowid), s.start, s.end, now);
        logged++;
      }
    })();
    return logged;
  }

  /**
   * Logs each finished band session that isn't gym work (a walk, football, a run…) as a workout
   * and an exercise time slot tied to it, so Today and the training list have it without you
   * logging it. Weights and strength are left to the gym app. Each is logged once: one you already
   * logged yourself (an exercise slot or a workout over that time) is left alone, and one you
   * delete stays deleted. A walk during a gym session is still logged: the gym slot covers the
   * whole visit, and says nothing of the walk. If the band later moves the times, both move with it, unless you changed
   * the slot. Returns how many it logged.
   */
  logSessionWorkouts(sessions: readonly WearableSession[], now = Date.now()): number {
    const seen = this.db.prepare('SELECT workout_id, entry_id, start_ms, end_ms FROM wearable_session_logged WHERE session_id = ?');
    const mark = this.db.prepare('INSERT OR REPLACE INTO wearable_session_logged (session_id, workout_id, entry_id, start_ms, end_ms, logged_ms) VALUES (?, ?, ?, ?, ?, ?)');
    const slotsThen = this.db.prepare(`SELECT e.label AS name, w.kind FROM entries e LEFT JOIN workouts w ON w.id = e.workout_id
      WHERE e.category = 'exercise' AND e.start_ms < ? AND e.end_ms > ?`);
    const workoutsThen = this.db.prepare('SELECT name, kind FROM workouts WHERE start_ms IS NOT NULL AND minutes > 0 AND start_ms < ? AND start_ms + minutes * 60000 > ?');
    const alreadyLogged = (s: WearableSession): boolean => {
      const then = [...slotsThen.all(s.end, s.start), ...workoutsThen.all(s.end, s.start)] as { name: string; kind: string | null }[];
      const walk = kindOfSession(s) === 'walk';
      // A slot you typed has no workout behind it, so only its label says it was the gym
      // ("Walk to the gym" is the walk itself).
      const gym = (t: { name: string; kind: string | null }) => (t.kind === null ? GYM_WORDS.test(t.name) && !/WALK|HIK|TREADMILL/i.test(t.name) : t.kind === 'strength');
      return then.some((t) => !(walk && gym(t)));
    };
    const entry = this.db.prepare('SELECT start_ms, end_ms FROM entries WHERE id = ?');
    // Below the gym app's ids, so a phone workout never lands on one of these.
    const addWorkout = this.db.prepare(`INSERT INTO workouts (id, day, start_ms, name, kind, minutes, calories, note, source, external_id, created_ms)
      VALUES (${nextPcId('workouts')}, ?, ?, ?, ?, ?, ?, NULL, 'band', ?, ?)`);
    const moveWorkout = this.db.prepare('UPDATE workouts SET day = ?, start_ms = ?, minutes = ?, calories = COALESCE(?, calories) WHERE id = ?');
    const addSlot = this.db.prepare("INSERT INTO entries (start_ms, end_ms, label, category, created_ms, workout_id) VALUES (?, ?, ?, 'exercise', ?, ?)");
    const moveSlot = this.db.prepare('UPDATE entries SET start_ms = ?, end_ms = ? WHERE id = ?');
    let logged = 0;
    this.db.transaction(() => {
      for (const s of sessions) {
        if (s.end > now || s.end <= s.start || isGymWork(s)) continue;
        const minutes = Math.round((s.end - s.start) / 60_000);
        const before = seen.get(s.id) as Row | undefined;
        if (before) {
          if (before['start_ms'] === s.start && before['end_ms'] === s.end) continue;
          const workoutId = before['workout_id'] as number | null;
          const entryId = before['entry_id'] as number | null;
          if (workoutId === null) continue;
          const e = entryId === null ? undefined : (entry.get(entryId) as Row | undefined);
          // Moved only while the slot is still what رقيب logged.
          if (e && e['start_ms'] === before['start_ms'] && e['end_ms'] === before['end_ms']) {
            moveSlot.run(s.start, s.end, entryId);
            moveWorkout.run(s.day, s.start, minutes, s.kcal, workoutId);
            mark.run(s.id, workoutId, entryId, s.start, s.end, now);
          }
          continue;
        }
        if (alreadyLogged(s)) {
          mark.run(s.id, null, null, s.start, s.end, now);
          continue;
        }
        const name = sessionName(s);
        const { lastInsertRowid: workoutId } = addWorkout.run(s.day, s.start, name, kindOfSession(s), minutes, s.kcal, s.id, now);
        const { lastInsertRowid: entryId } = addSlot.run(s.start, s.end, name, now, Number(workoutId));
        mark.run(s.id, Number(workoutId), Number(entryId), s.start, s.end, now);
        logged++;
      }
    })();
    return logged;
  }

  saveWorkoutHeart(h: WorkoutHeart, now = Date.now()): void {
    this.db
      .prepare(`
        INSERT OR REPLACE INTO workout_heart (workout_id, start_ms, end_ms, total_kcal, active_kcal, avg_hr, max_hr, zone_light_s, zone_moderate_s, zone_vigorous_s, zone_peak_s, hr_series, updated_ms)
        VALUES (@workoutId, @start, @end, @totalKcal, @activeKcal, @avgHr, @maxHr, @zl, @zm, @zv, @zp, @series, @now)`)
      .run({ ...h, ...zoneParams(h.zones), series: seriesParam(h.series), now });
  }

  /** Workouts on these days with a start and minutes: what the band's heart rate is read over. */
  timedWorkouts(from: string, to: string): TimedWorkout[] {
    return (this.db.prepare("SELECT id, day, start_ms, minutes FROM workouts WHERE day BETWEEN ? AND ? AND start_ms IS NOT NULL AND minutes > 0 AND source != 'band' ORDER BY start_ms").all(from, to) as Row[]).map((r) => ({
      id: r['id'] as number,
      day: r['day'] as string,
      start: r['start_ms'] as number,
      end: (r['start_ms'] as number) + Math.round((r['minutes'] as number) * 60_000),
    }));
  }

  /** When each saved workout heart reading was taken, and over what time. */
  heartReadings(ids: readonly number[]): Map<number, { start: number; end: number; updated: number }> {
    if (!ids.length) return new Map();
    const rows = this.db.prepare(`SELECT workout_id, start_ms, end_ms, updated_ms FROM workout_heart WHERE workout_id IN (${ids.map(() => '?').join()})`).all(...ids) as Row[];
    return new Map(rows.map((r) => [r['workout_id'] as number, { start: r['start_ms'] as number, end: r['end_ms'] as number, updated: r['updated_ms'] as number }]));
  }

  /** Band sessions on these days that have their heart rate saved, and when each was saved. */
  sessionSeriesSaved(from: string, to: string): Map<string, number> {
    const rows = this.db.prepare('SELECT id, updated_ms FROM wearable_sessions WHERE day BETWEEN ? AND ? AND hr_series IS NOT NULL').all(from, to) as Row[];
    return new Map(rows.map((r) => [r['id'] as string, r['updated_ms'] as number]));
  }

  days(from: string, to: string): WearableDay[] {
    return (this.db.prepare('SELECT * FROM wearable_days WHERE day BETWEEN ? AND ? ORDER BY day').all(from, to) as Row[]).map(dayFrom);
  }

  sessions(from: string, to: string): WearableSession[] {
    return (this.db.prepare('SELECT * FROM wearable_sessions WHERE day BETWEEN ? AND ? ORDER BY start_ms').all(from, to) as Row[]).map(sessionFrom);
  }

  sleep(from: string, to: string): WearableSleep[] {
    return (this.db.prepare('SELECT * FROM wearable_sleep WHERE day BETWEEN ? AND ? ORDER BY start_ms').all(from, to) as Row[]).map(sleepFrom);
  }

  /** The band's sleep that ended on these days, with your heart rate while asleep. */
  sleepDetails(from: string, to: string): SleepDetail[] {
    const sleeps = this.sleep(from, to);
    if (!sleeps.length) return [];
    // A night starts the evening before, so the day before's heart rate is needed too.
    const series = new Map(this.days(shiftDay(from, -1), to).map((d) => [d.day, d.series ?? null]));
    return sleeps.map((s) => {
      const bpm: number[] = [];
      for (const day of [shiftDay(s.day, -1), s.day]) {
        const all = series.get(day);
        if (all) for (const b of sliceSeries(all, s.start, s.end).bpm) if (b !== null) bpm.push(b);
      }
      return { ...s, avgHr: bpm.length ? bpm.reduce((a, b) => a + b, 0) / bpm.length : null, lowHr: bpm.length ? Math.min(...bpm) : null };
    });
  }

  /** Heart readings for workouts on these days, by workout id. */
  workoutHearts(from: string, to: string): Map<number, WorkoutHeart> {
    const rows = this.db.prepare('SELECT h.* FROM workout_heart h JOIN workouts w ON w.id = h.workout_id WHERE w.day BETWEEN ? AND ?').all(from, to) as Row[];
    return new Map(rows.map((r) => [r['workout_id'] as number, heartFrom(r)]));
  }
}

const textOf = (s: WearableSession) => `${s.type ?? ''} ${s.name ?? ''}`.toUpperCase();

const GYM_WORDS = /WEIGHT|STRENGTH|LIFT|GYM|CROSSFIT|CIRCUIT|CALISTHENIC|RESISTANCE/i;

/** Weights and strength: the gym app logs those, so the band's copy isn't logged again. */
export const isGymWork = (s: WearableSession): boolean => GYM_WORDS.test(textOf(s));

/** The workout kind a band session counts as. */
export function kindOfSession(s: WearableSession): 'walk' | 'run' | 'cycle' | 'swim' | 'sport' | 'other' {
  const t = textOf(s);
  if (/WALK|HIK/.test(t)) return 'walk';
  if (/RUN|JOG|TREADMILL/.test(t)) return 'run';
  if (/BIK|CYCL|SPINNING/.test(t)) return 'cycle';
  if (/SWIM/.test(t)) return 'swim';
  if (/SOCCER|FOOTBALL|FUTSAL|BASKET|TENNIS|PADEL|SQUASH|VOLLEY|BADMINTON|HANDBALL|BOX|MARTIAL|RUGBY|HOCKEY|CRICKET/.test(t)) return 'sport';
  return 'other';
}

/** What the slot and workout are called: the band's own name, else its type (SOCCER → Football). */
export function sessionName(s: WearableSession): string {
  const raw = s.name ?? (s.type ? s.type.charAt(0) + s.type.slice(1).toLowerCase().replace(/_/g, ' ') : 'Exercise');
  return /^soccer$/i.test(raw) ? 'Football' : raw;
}

/** 2026-12-08 → 2026-12-07 for -1. */
function shiftDay(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** How much of two spans overlap, as a share of the shorter one (0–1). */
export function overlapShare(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const shorter = Math.min(a.end - a.start, b.end - b.start);
  return shared > 0 && shorter > 0 ? shared / shorter : 0;
}

/** Seconds in the zones that count as training: moderate and up (Fitbit's fat burn, cardio and peak). */
export const trainingSeconds = (z: Zones | null): number => (z ? z.moderate + z.vigorous + z.peak : 0);

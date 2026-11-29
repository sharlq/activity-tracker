// What the band measured, as رقيب keeps it: each day's calories burned, steps, resting heart
// rate, HRV and time in heart-rate zones; the band's own exercise sessions; its sleep; and the
// heart rate and calories over each workout logged here. googleHealth.ts fills these tables;
// the window reads them through buildHeart.
import type Database from 'better-sqlite3';
import type { HrSeries } from './heartZones.ts';
import { parseSeries } from './heartZones.ts';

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
});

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
      INSERT OR REPLACE INTO wearable_sleep (id, day, start_ms, end_ms, asleep_min, awake_min, light_min, deep_min, rem_min, main, updated_ms)
      VALUES (@id, @day, @start, @end, @asleepMin, @awakeMin, @lightMin, @deepMin, @remMin, @main, @now)`);
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM wearable_sleep WHERE day BETWEEN ? AND ?').run(from, to);
      for (const s of sleeps) insert.run({ ...s, main: s.main ? 1 : 0, now });
    })();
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
    return (this.db.prepare('SELECT id, day, start_ms, minutes FROM workouts WHERE day BETWEEN ? AND ? AND start_ms IS NOT NULL AND minutes > 0 ORDER BY start_ms').all(from, to) as Row[]).map((r) => ({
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

  /** Heart readings for workouts on these days, by workout id. */
  workoutHearts(from: string, to: string): Map<number, WorkoutHeart> {
    const rows = this.db.prepare('SELECT h.* FROM workout_heart h JOIN workouts w ON w.id = h.workout_id WHERE w.day BETWEEN ? AND ?').all(from, to) as Row[];
    return new Map(rows.map((r) => [r['workout_id'] as number, heartFrom(r)]));
  }
}

/** How much of two spans overlap, as a share of the shorter one (0–1). */
export function overlapShare(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const shared = Math.min(a.end, b.end) - Math.max(a.start, b.start);
  const shorter = Math.min(a.end - a.start, b.end - b.start);
  return shared > 0 && shorter > 0 ? shared / shorter : 0;
}

/** Seconds in the zones that count as training: moderate and up (Fitbit's fat burn, cardio and peak). */
export const trainingSeconds = (z: Zones | null): number => (z ? z.moderate + z.vigorous + z.peak : 0);

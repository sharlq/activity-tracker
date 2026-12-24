// The window's Fitbit routes under /v1/ui/fitbit: heart-rate zones 1–5, calories burned, the
// band's sessions and sleep, your max heart rate, and connecting the band. ui.ts has already
// checked the cookie and header.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, readJson, send } from './api.ts';
import { dataDir } from './config.ts';
import { parseLocalDate } from './dates.ts';
import type { Connecting, SyncStatus } from './googleHealth.ts';
import { addDays, GOOGLE_HEALTH_FILE, loadGoogleClient, loadToken, startConnect, STATUS_KEY, SYNCED_KEY } from './googleHealth.ts';
import type { FiveZones, HrSeries } from './heartZones.ts';
import { fiveZones, hrStats, MAX_HR_KEY, maxHrFrom, sliceSeries, zoneBpm } from './heartZones.ts';
import type { Journal, Workout } from './journal.ts';
import type { SleepDetail, WearableDay, WearableSession, WorkoutHeart, ZoneBounds } from './wearable.ts';
import { overlapShare, ZONE_BOUNDS_KEY } from './wearable.ts';

export interface FitbitConnection {
  /** google-health.json is there and readable. */
  setUp: boolean;
  /** What's wrong with google-health.json, if anything. */
  problem: string | null;
  connected: boolean;
  /** When the sign-in runs out, for a Google project still in Testing (7 days). */
  refreshExpiresAt: number | null;
  status: SyncStatus | null;
  syncedUntil: string | null;
  file: string;
}

/** One session on the day: a workout logged here, a session the band recorded, or both at once. */
export interface HeartSession {
  name: string;
  start: number;
  end: number;
  workoutId: number | null;
  /** The band's own record of it. */
  band: WearableSession | null;
  /** Seconds in zones 1–5 (index 0 is Zone 1); null without heart rate or a max heart rate. */
  zones: FiveZones | null;
  kcal: number | null;
  avgHr: number | null;
  maxHr: number | null;
  zoneMinutes: number | null;
}

export interface MaxHr {
  maxHr: number | null;
  /** 'set': yours; 'band': the top of the band's peak zone, from your age. */
  source: 'set' | 'band' | null;
  /** The bpm each zone runs from and to. */
  zones: { zone: number; min: number; max: number }[];
}

export type HeartDay = Omit<WearableDay, 'series' | 'zones'> & { zones: FiveZones | null; eatenKcal: number | null };

export interface HeartView {
  day: string;
  connection: FitbitConnection;
  max: MaxHr;
  /** That day's totals from the band, if any. */
  today: HeartDay | null;
  /** Each of the 7 days up to that day, oldest first, with what you ate for the balance. */
  week: HeartDay[];
  sessions: HeartSession[];
  /** The band's sleep you woke from that day, stage by stage, with your heart rate asleep. */
  sleep: SleepDetail[];
  /** Workouts that day without a start time, so no heart rate can be read for them. */
  untimed: string[];
  missingTimes: Pick<Workout, 'id' | 'name' | 'day' | 'start' | 'minutes' | 'source'>[];
}

export function connectionOf(journal: Journal, dir = dataDir()): FitbitConnection {
  let setUp = false;
  let problem: string | null = null;
  let connected = false;
  let refreshExpiresAt: number | null = null;
  try {
    setUp = loadGoogleClient(dir) !== null;
    const token = loadToken(dir);
    connected = token !== null;
    refreshExpiresAt = token?.refreshExpiresAt ?? null;
  } catch (error) {
    problem = (error as Error).message;
  }
  const status = (journal.get(STATUS_KEY) as SyncStatus | undefined) ?? null;
  const synced = journal.get(SYNCED_KEY);
  return { setUp, problem, connected, refreshExpiresAt, status, syncedUntil: typeof synced === 'string' ? synced : null, file: GOOGLE_HEALTH_FILE };
}

export function maxHrOf(journal: Journal): MaxHr {
  const bounds = (journal.get(ZONE_BOUNDS_KEY) as ZoneBounds | undefined) ?? {};
  const { maxHr, source } = maxHrFrom(journal.get(MAX_HR_KEY), bounds.peak?.max);
  return { maxHr, source, zones: maxHr ? zoneBpm(maxHr) : [] };
}

/**
 * Workouts and the band's sessions, the two joined when they cover the same time. Zones come
 * from the workout's own heart rate, else the band's session, else that stretch of the day's.
 */
export function heartSessions(
  workouts: readonly Workout[],
  hearts: Map<number, WorkoutHeart>,
  band: readonly WearableSession[],
  maxHr: number | null,
  daySeries: HrSeries | null = null,
): { sessions: HeartSession[]; untimed: string[] } {
  const used = new Set<string>();
  const sessions: HeartSession[] = [];
  const untimed: string[] = [];
  const zonesOver = (span: { start: number; end: number }, ...series: (HrSeries | null | undefined)[]) => {
    const own = series.find((s) => s && s.bpm.some((b) => b !== null)) ?? (daySeries ? sliceSeries(daySeries, span.start, span.end) : null);
    return { zones: fiveZones(own, maxHr), stats: hrStats(own) };
  };
  for (const w of workouts) {
    if (w.start === null || !w.minutes) {
      untimed.push(w.name);
      continue;
    }
    const span = { start: w.start, end: w.start + w.minutes * 60_000 };
    const match = band.filter((b) => !used.has(b.id)).map((b) => ({ b, share: overlapShare(span, b) })).filter((x) => x.share >= 0.5).sort((a, b) => b.share - a.share)[0]?.b ?? null;
    if (match) used.add(match.id);
    const heart = hearts.get(w.id) ?? null;
    const { zones, stats } = zonesOver(span, heart?.series, match?.series);
    sessions.push({
      name: w.name,
      ...span,
      workoutId: w.id,
      band: match,
      zones,
      kcal: match?.kcal ?? heart?.totalKcal ?? null,
      avgHr: match?.avgHr ?? heart?.avgHr ?? stats.avg,
      maxHr: heart?.maxHr ?? stats.max,
      zoneMinutes: match?.zoneMinutes ?? null,
    });
  }
  for (const b of band) {
    if (used.has(b.id)) continue;
    const { zones, stats } = zonesOver(b, b.series);
    sessions.push({ name: b.name ?? typeName(b.type), start: b.start, end: b.end, workoutId: null, band: b, zones, kcal: b.kcal, avgHr: b.avgHr ?? stats.avg, maxHr: stats.max, zoneMinutes: b.zoneMinutes });
  }
  return { sessions: sessions.sort((a, b) => a.start - b.start), untimed };
}

/** WEIGHTLIFTING → Weightlifting. */
export const typeName = (type: string | null) => (type ? type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, ' ') : 'Exercise');

const emptyDay = (day: string): WearableDay => ({ day, totalKcal: null, activeKcal: null, steps: null, restingHr: null, hrvMs: null, zones: null, series: null });

export function buildHeart(journal: Journal, date: string, dir = dataDir()): HeartView {
  const from = addDays(date, -6);
  const max = maxHrOf(journal);
  const days = new Map(journal.wearable.days(from, date).map((d) => [d.day, d]));
  const eaten = new Map(journal.foodTotalsBetween(from, date).map((d) => [d.day, d]));
  const workouts = journal.workouts(date);
  const { sessions, untimed } = heartSessions(workouts, journal.wearable.workoutHearts(date, date), journal.wearable.sessions(date, date), max.maxHr, days.get(date)?.series ?? null);
  const heartDay = (d: WearableDay): HeartDay => {
    const { series, zones: _googleZones, ...rest } = d;
    const e = eaten.get(d.day);
    return { ...rest, zones: fiveZones(series ?? null, max.maxHr), eatenKcal: e && e.items > 0 ? e.calories : null };
  };
  const week = Array.from({ length: 7 }, (_, i) => heartDay(days.get(addDays(from, i)) ?? emptyDay(addDays(from, i))));
  return {
    day: date,
    connection: connectionOf(journal, dir),
    max,
    today: days.has(date) ? (week.at(-1) as HeartDay) : null,
    week,
    sessions,
    sleep: journal.wearable.sleepDetails(date, date),
    untimed,
    missingTimes: workouts.filter((w) => w.start === null || !w.minutes)
      .map(({ id, name, day, start, minutes, source }) => ({ id, name, day, start, minutes, source })),
  };
}

/** Minutes in Zone 2 and up over the days, for a quick line. */
export const zoneMinutesFrom = (zones: FiveZones | null, fromZone = 2) => (zones ? Math.round(zones.slice(fromZone - 1).reduce((a, b) => a + b, 0) / 60) : 0);

let connecting: Connecting | null = null;

/** Sets your max heart rate (100–240), or with null goes back to the band's. */
export function setMaxHr(journal: Journal, value: unknown): MaxHr {
  if (value === null) journal.set(MAX_HR_KEY, null);
  else if (typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 240) journal.set(MAX_HR_KEY, value);
  else throw new HttpError(400, 'Max heart rate must be a whole number of bpm from 100 to 240');
  return maxHrOf(journal);
}

/** Handles a Fitbit route; false when the route isn't one of these. */
export async function heartRoutes(
  journal: Journal,
  method: string,
  route: string,
  url: URL,
  request: IncomingMessage,
  response: ServerResponse,
  today: string,
  sync?: (why: string, gapMs?: number) => Promise<void> | null,
): Promise<boolean> {
  if (!route.startsWith('/fitbit')) return false;
  if (method === 'GET' && route === '/fitbit') {
    const date = url.searchParams.get('date') ?? today;
    if (parseLocalDate(date) === null) throw new HttpError(400, 'date must look like 2026-11-05');
    send(response, 200, buildHeart(journal, date));
    return true;
  }
  if (method === 'PUT' && route === '/fitbit/max-hr') {
    const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
    send(response, 200, setMaxHr(journal, body['maxHr'] ?? null));
    return true;
  }
  if (method === 'POST' && route === '/fitbit/connect') {
    const client = loadGoogleClient(dataDir());
    if (!client) throw new HttpError(409, `Make ${GOOGLE_HEALTH_FILE} in the data folder first (README: "Fitbit")`);
    if (!connecting) {
      const started = await startConnect(dataDir(), client);
      connecting = started;
      started.done.then(
        () => void sync?.('just connected', 0),
        () => undefined,
      ).finally(() => {
        if (connecting === started) connecting = null;
      });
    }
    send(response, 200, { url: connecting.url });
    return true;
  }
  if (method === 'POST' && route === '/fitbit/sync') {
    if (journal.get('privacy.off.fitbit') === true) throw new HttpError(409, 'Turn on Fitbit in Settings to sync');
    const running = sync?.('asked from the window', 0) ?? null;
    if (running) await running;
    send(response, 200, connectionOf(journal));
    return true;
  }
  return false;
}

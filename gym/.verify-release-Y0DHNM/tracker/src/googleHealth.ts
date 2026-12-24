// Brings in what the Fitbit band measured, through the Google Health API (the Fitbit Web API
// was switched off on 2 November 2026): each day's calories burned, steps, resting heart rate,
// HRV and time in heart-rate zones; the band's exercise sessions and sleep; and the heart rate,
// zones and calories over each workout logged here. Saved through wearable.ts.
//
// Off until google-health.json in the data folder holds your own OAuth client, from a Google
// Cloud project with the Google Health API turned on (README: "Fitbit"):
//
//   { "clientId": "….apps.googleusercontent.com", "clientSecret": "…" }
//
// Then `raqib fitbit connect` (or Connect in the window) signs in once in the browser and keeps
// a refresh token in google-health-token.json next to it. Nothing is ever written to Google.
import Database from 'better-sqlite3';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import type { Logger } from './logger.ts';
import { dayKey } from './planner.ts';
import type { HrSeries } from './heartZones.ts';
import { hrStats } from './heartZones.ts';
import type { SleepStage, SleepStageName, WearableDay, WearableSession, WearableSleep, WorkoutHeart, ZoneBounds, ZoneName, Zones } from './wearable.ts';
import { WearableStore, ZONE_BOUNDS_KEY } from './wearable.ts';

export const GOOGLE_HEALTH_FILE = 'google-health.json';
export const GOOGLE_HEALTH_TOKEN_FILE = 'google-health-token.json';
export const API_BASE = 'https://health.googleapis.com/v4/users/me';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Where Google sends the browser back after you sign in. A Web client needs exactly this as its redirect URI. */
export const REDIRECT_PORT = 47615;
export const REDIRECT_URI = `http://127.0.0.1:${REDIRECT_PORT}/callback`;
export const SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
];
/** The furthest back one sync reaches (the API's limit for calories and heart rate in one call). */
export const MAX_DAYS = 14;

export interface GoogleClient {
  clientId: string;
  clientSecret: string;
}

export interface GoogleToken {
  refreshToken: string;
  accessToken?: string;
  /** When the access token runs out (ms). */
  expiresAt?: number;
  /** When the refresh token runs out (ms): a project left in Testing gives one for 7 days. */
  refreshExpiresAt?: number | null;
  connectedAt: number;
}

/** The sign-in has run out or was taken back: `raqib fitbit connect` again. */
export class ReconnectNeeded extends Error {}

function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`);
  }
}

/** Your OAuth client, from google-health.json in the data folder; null when there's no file. */
export function loadGoogleClient(dir: string): GoogleClient | null {
  const file = join(dir, GOOGLE_HEALTH_FILE);
  if (!existsSync(file)) return null;
  const raw = readJsonFile(file);
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  // The JSON Google lets you download nests it under "installed" or "web"; take either as is.
  const c = (r['installed'] ?? r['web'] ?? r) as Record<string, unknown>;
  const clientId = c['clientId'] ?? c['client_id'];
  const clientSecret = c['clientSecret'] ?? c['client_secret'];
  if (typeof clientId !== 'string' || !clientId.endsWith('.apps.googleusercontent.com')) throw new Error(`${file}: "clientId" must be the OAuth client ID (….apps.googleusercontent.com)`);
  if (typeof clientSecret !== 'string' || clientSecret.length < 10) throw new Error(`${file}: "clientSecret" must be the OAuth client secret`);
  return { clientId, clientSecret };
}

export function loadToken(dir: string): GoogleToken | null {
  const file = join(dir, GOOGLE_HEALTH_TOKEN_FILE);
  if (!existsSync(file)) return null;
  const raw = readJsonFile(file) as Partial<GoogleToken>;
  return typeof raw.refreshToken === 'string' && raw.refreshToken ? (raw as GoogleToken) : null;
}

export function saveToken(dir: string, token: GoogleToken): void {
  writeFileSync(join(dir, GOOGLE_HEALTH_TOKEN_FILE), `${JSON.stringify(token, null, 2)}\n`, { mode: 0o600 });
}

export function forgetToken(dir: string): boolean {
  const file = join(dir, GOOGLE_HEALTH_TOKEN_FILE);
  if (!existsSync(file)) return false;
  rmSync(file);
  return true;
}

type Response = { ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> };
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

async function tokenRequest(params: Record<string, string>, fetchImpl: Fetch): Promise<Record<string, unknown>> {
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  let body: Record<string, unknown> = {};
  try {
    body = (await response.json()) as Record<string, unknown>;
  } catch {
    // Reported below by its status.
  }
  if (response.ok) return body;
  if (body['error'] === 'invalid_grant') throw new ReconnectNeeded('The Fitbit sign-in has run out or was revoked: connect again');
  throw new Error(`Google sign-in answered ${response.status}${body['error'] ? ` (${String(body['error'])}${body['error_description'] ? `: ${String(body['error_description'])}` : ''})` : ''}`);
}

// Signing in ------------------------------------------------------------------

const base64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** The address to sign in at, with a PKCE challenge and a state to check on the way back. */
export function authUrl(client: GoogleClient, state: string, verifier: string): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
    code_challenge: base64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
  });
  return `${AUTH_URL}?${params}`;
}

/** Turns the code from the sign-in into a token, and keeps it. */
export async function exchangeCode(dir: string, client: GoogleClient, code: string, verifier: string, fetchImpl: Fetch = fetch, now = Date.now()): Promise<GoogleToken> {
  const body = await tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: REDIRECT_URI }, fetchImpl);
  const refreshToken = body['refresh_token'];
  if (typeof refreshToken !== 'string') throw new Error('Google gave no refresh token; try connecting again');
  const refreshIn = Number(body['refresh_token_expires_in']);
  const token: GoogleToken = {
    refreshToken,
    accessToken: String(body['access_token']),
    expiresAt: now + Number(body['expires_in'] ?? 3600) * 1000,
    refreshExpiresAt: Number.isFinite(refreshIn) && refreshIn > 0 ? now + refreshIn * 1000 : null,
    connectedAt: now,
  };
  saveToken(dir, token);
  return token;
}

const PAGE = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;max-width:32em;margin:15vh auto;padding:0 16px;color:#222"><h1 style="font-size:22px">${title}</h1><p>${text}</p></body>`;

export interface Connecting {
  /** Open this in a browser to sign in. */
  url: string;
  /** Settles once you've signed in (or after 10 minutes, or on a failure). */
  done: Promise<GoogleToken>;
}

/**
 * Starts signing in: listens on 127.0.0.1 for Google to send the browser back, swaps the code
 * for a token and keeps it. Only one sign-in at a time, since they share the port.
 */
export async function startConnect(dir: string, client: GoogleClient, fetchImpl: Fetch = fetch): Promise<Connecting> {
  const state = base64url(randomBytes(16));
  const verifier = base64url(randomBytes(48));
  let finish!: (token: GoogleToken) => void;
  let fail!: (error: Error) => void;
  const done = new Promise<GoogleToken>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', REDIRECT_URI);
    if (url.pathname !== '/callback') {
      response.writeHead(404).end();
      return;
    }
    const answer = (status: number, title: string, text: string) => response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE(title, text));
    if (url.searchParams.get('state') !== state) return answer(400, 'That sign-in is not this one', 'Start connecting again from رقيب.');
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    if (error || !code) {
      answer(400, 'Not connected', `Google said: ${error ?? 'no code'}. You can close this tab.`);
      fail(new Error(`Sign-in was not finished (${error ?? 'no code'})`));
      return;
    }
    exchangeCode(dir, client, code, verifier, fetchImpl).then(
      (token) => {
        answer(200, 'Fitbit connected', 'رقيب will bring in your band’s data from now on. You can close this tab.');
        finish(token);
      },
      (e: unknown) => {
        answer(500, 'Not connected', `${(e as Error).message}. You can close this tab.`);
        fail(e as Error);
      },
    );
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) => reject(e.code === 'EADDRINUSE' ? new Error(`Port ${REDIRECT_PORT} is in use: another Fitbit sign-in is open (finish or close it)`) : e));
    server.listen(REDIRECT_PORT, '127.0.0.1', resolve);
  });
  const timeout = setTimeout(() => fail(new Error('Nobody signed in within 10 minutes')), 10 * 60_000);
  done.then(
    () => undefined,
    () => undefined,
  ).finally(() => {
    clearTimeout(timeout);
    server.close();
  });
  return { url: authUrl(client, state, verifier), done };
}

// Reading ----------------------------------------------------------------------

export class GoogleHealth {
  private readonly dir: string;
  private readonly client: GoogleClient;
  private token: GoogleToken;
  private readonly fetchImpl: Fetch;
  private readonly now: () => number;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(
    dir: string,
    client: GoogleClient,
    token: GoogleToken,
    fetchImpl: Fetch = fetch,
    now: () => number = Date.now,
    wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.dir = dir;
    this.client = client;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.wait = wait;
  }

  private async accessToken(): Promise<string> {
    if (this.token.accessToken && (this.token.expiresAt ?? 0) > this.now() + 60_000) return this.token.accessToken;
    const body = await tokenRequest({ grant_type: 'refresh_token', refresh_token: this.token.refreshToken, client_id: this.client.clientId, client_secret: this.client.clientSecret }, this.fetchImpl);
    const refreshIn = Number(body['refresh_token_expires_in']);
    this.token = {
      ...this.token,
      refreshToken: typeof body['refresh_token'] === 'string' ? body['refresh_token'] : this.token.refreshToken,
      accessToken: String(body['access_token']),
      expiresAt: this.now() + Number(body['expires_in'] ?? 3600) * 1000,
      ...(Number.isFinite(refreshIn) && refreshIn > 0 ? { refreshExpiresAt: this.now() + refreshIn * 1000 } : {}),
    };
    saveToken(this.dir, this.token);
    return this.token.accessToken as string;
  }

  /** One call, tried again with a growing wait when Google is busy (429, 503, 504). */
  async call(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Record<string, unknown>> {
    for (let attempt = 0; ; attempt++) {
      const response = await this.fetchImpl(`${API_BASE}${path}`, {
        method,
        headers: { Authorization: `Bearer ${await this.accessToken()}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.ok) return (await response.json()) as Record<string, unknown>;
      if ([429, 503, 504].includes(response.status) && attempt < 3) {
        await this.wait(1000 * 2 ** attempt + Math.random() * 500);
        continue;
      }
      if (response.status === 401) this.token = { ...this.token, accessToken: undefined };
      const text = await response.text().catch(() => '');
      let message = text;
      try {
        const e = JSON.parse(text) as { error?: { message?: string; status?: string } };
        message = e.error?.message ?? text;
        if (/ACCOUNT_NOT_LINKED/.test(text)) message = 'Your Google account is not linked to the Google Health app yet: sign in there on your phone first';
      } catch {
        // Not JSON: the text as it is.
      }
      throw new Error(`Google Health ${method} ${path.split('?')[0]} answered ${response.status}: ${message.slice(0, 300)}`);
    }
  }

  /** Every data point a list (or reconcile) call has, over all its pages. */
  async list(type: string, filter: string, { reconcile = false, pageSize }: { reconcile?: boolean; pageSize?: number } = {}): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    let pageToken = '';
    for (let page = 0; page < 200; page++) {
      const params = new URLSearchParams({ filter });
      if (pageSize) params.set('pageSize', String(pageSize));
      if (pageToken) params.set('pageToken', pageToken);
      const body = await this.call('GET', `/dataTypes/${type}/dataPoints${reconcile ? ':reconcile' : ''}?${params}`);
      out.push(...((body['dataPoints'] as Record<string, unknown>[] | undefined) ?? []));
      pageToken = typeof body['nextPageToken'] === 'string' ? body['nextPageToken'] : '';
      if (!pageToken) break;
    }
    return out;
  }

  /** One total per local day, from..to (both included). */
  async dailyRollUp(type: string, from: string, to: string): Promise<Record<string, unknown>[]> {
    const body = await this.call('POST', `/dataTypes/${type}/dataPoints:dailyRollUp`, {
      range: { start: civil(from), end: civil(addDays(to, 1)) },
      windowSizeDays: 1,
      pageSize: MAX_DAYS,
    });
    return (body['rollupDataPoints'] as Record<string, unknown>[] | undefined) ?? [];
  }

  /** Totals over one span of time, as a single window. */
  async rollUp(type: string, start: number, end: number): Promise<Record<string, unknown>[]> {
    const seconds = Math.max(1, Math.round((end - start) / 1000));
    const body = await this.call('POST', `/dataTypes/${type}/dataPoints:rollUp`, {
      range: { startTime: new Date(start).toISOString(), endTime: new Date(start + seconds * 1000).toISOString() },
      windowSize: `${seconds}s`,
    });
    return (body['rollupDataPoints'] as Record<string, unknown>[] | undefined) ?? [];
  }

  /** Heart rate from start to end, the average over each `step` seconds (Zones 1–5 come from it). */
  async hrSeries(start: number, end: number, step: number): Promise<HrSeries> {
    const count = Math.max(1, Math.ceil((end - start) / (step * 1000)));
    const bpm: (number | null)[] = new Array(count).fill(null);
    const request = { range: { startTime: new Date(start).toISOString(), endTime: new Date(start + count * step * 1000).toISOString() }, windowSize: `${step}s`, pageSize: 10_000 };
    let pageToken = '';
    for (let page = 0; page < 20; page++) {
      const body = await this.call('POST', '/dataTypes/heart-rate/dataPoints:rollUp', pageToken ? { ...request, pageToken } : request);
      for (const p of (body['rollupDataPoints'] as Record<string, unknown>[] | undefined) ?? []) {
        const at = timeOf(p['startTime']);
        const avg = numberOf(obj(p['heartRate'])['beatsPerMinuteAvg']);
        const i = at === null ? -1 : Math.round((at - start) / (step * 1000));
        if (avg !== null && i >= 0 && i < count) bpm[i] = Math.round(avg);
      }
      pageToken = typeof body['nextPageToken'] === 'string' ? body['nextPageToken'] : '';
      if (!pageToken) break;
    }
    return { start, step, bpm };
  }

  get currentToken(): GoogleToken {
    return this.token;
  }
}

// Reading the answers ------------------------------------------------------------

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (typeof v === 'object' && v !== null ? (v as Obj) : {});
/** A number, from a JSON number or an int64 string ("72"); null otherwise. */
export const numberOf = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
/** Seconds from a duration ("1800s", "3.5s"). */
export const secondsOf = (v: unknown): number | null => (typeof v === 'string' ? numberOf(v.replace(/s$/, '')) : numberOf(v));
const timeOf = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return dayKey(new Date(y, m - 1, d + n, 12).getTime());
}
const civil = (day: string) => {
  const [year, month, d] = day.split('-').map(Number);
  return { date: { year, month, day: d }, time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 } };
};
const dayOfDate = (v: unknown): string | null => {
  const d = obj(v);
  const [y, m, dd] = [numberOf(d['year']), numberOf(d['month']), numberOf(d['day'])];
  return y && m && dd ? `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}` : null;
};

/** Google's zone names, old (Fitbit) and new, as the four رقيب keeps. */
const ZONE_OF: Record<string, ZoneName> = { LIGHT: 'light', MODERATE: 'moderate', FAT_BURN: 'moderate', VIGOROUS: 'vigorous', CARDIO: 'vigorous', PEAK: 'peak' };
const emptyZones = (): Zones => ({ light: 0, moderate: 0, vigorous: 0, peak: 0 });

/** Seconds in each zone from a timeInHeartRateZone value; null when it has none. */
export function zonesOf(value: unknown): Zones | null {
  const list = obj(value)['timeInHeartRateZones'];
  if (!Array.isArray(list)) return null;
  const z = emptyZones();
  let any = false;
  for (const item of list) {
    const zone = ZONE_OF[String(obj(item)['heartRateZone'] ?? obj(item)['heartRateZoneType'] ?? '')];
    const s = secondsOf(obj(item)['duration']);
    if (zone && s !== null) {
      z[zone] += s;
      any = true;
    }
  }
  return any ? z : null;
}

const addZones = (a: Zones | null, b: Zones | null): Zones | null => (a && b ? { light: a.light + b.light, moderate: a.moderate + b.moderate, vigorous: a.vigorous + b.vigorous, peak: a.peak + b.peak } : (a ?? b));

/** The local day a daily-rollup point is for. */
const rollupDay = (p: Obj): string | null => dayOfDate(obj(p['civilStartTime'])['date']);

export function parseSession(p: Obj): WearableSession | null {
  const e = obj(p['exercise']);
  const interval = obj(e['interval']);
  const start = timeOf(interval['startTime']);
  const end = timeOf(interval['endTime']);
  if (start === null || end === null || end <= start) return null;
  const m = obj(e['metricsSummary']);
  const zd = obj(m['heartRateZoneDurations']);
  const zones = ['lightTime', 'moderateTime', 'vigorousTime', 'peakTime'].map((k) => secondsOf(zd[k]));
  return {
    id: String(p['dataPointName'] ?? p['name'] ?? `exercise:${start}`),
    day: dayKey(start),
    start,
    end,
    type: typeof e['exerciseType'] === 'string' ? e['exerciseType'] : null,
    name: typeof e['displayName'] === 'string' && e['displayName'].trim() ? e['displayName'].trim() : null,
    activeSeconds: secondsOf(e['activeDuration']),
    kcal: numberOf(m['caloriesKcal']),
    avgHr: numberOf(m['averageHeartRateBeatsPerMinute']),
    zoneMinutes: numberOf(m['activeZoneMinutes']),
    zones: zones.every((v) => v === null) ? null : { light: zones[0] ?? 0, moderate: zones[1] ?? 0, vigorous: zones[2] ?? 0, peak: zones[3] ?? 0 },
  };
}

const STAGE_OF: Record<string, SleepStageName> = { AWAKE: 'awake', REM: 'rem', LIGHT: 'light', DEEP: 'deep', ASLEEP: 'asleep', RESTLESS: 'restless' };

export function parseSleep(p: Obj): WearableSleep | null {
  const s = obj(p['sleep']);
  const interval = obj(s['interval']);
  const start = timeOf(interval['startTime']);
  const end = timeOf(interval['endTime']);
  if (start === null || end === null || end <= start) return null;
  const summary = obj(s['summary']);
  const meta = obj(s['metadata']);
  const stageSummary = (Array.isArray(summary['stagesSummary']) ? summary['stagesSummary'] : []).map(obj);
  const stage = (type: string, field = 'minutes') => {
    const item = stageSummary.find((x) => x['type'] === type);
    return item ? numberOf(item[field]) : null;
  };
  const stages = (Array.isArray(s['stages']) ? s['stages'] : [])
    .map(obj)
    .map((x) => ({ start: timeOf(x['startTime']), end: timeOf(x['endTime']), stage: STAGE_OF[String(x['type'] ?? '')] }))
    .filter((x): x is SleepStage => x.start !== null && x.end !== null && x.end > x.start && x.stage !== undefined)
    .sort((a, b) => a.start - b.start);
  return {
    id: String(p['dataPointName'] ?? p['name'] ?? `sleep:${start}`),
    day: dayKey(end),
    start,
    end,
    asleepMin: numberOf(summary['minutesAsleep']) ?? Math.round((end - start) / 60_000),
    awakeMin: numberOf(summary['minutesAwake']),
    lightMin: stage('LIGHT'),
    deepMin: stage('DEEP'),
    remMin: stage('REM'),
    main: meta['mainSleep'] === true,
    inBedMin: numberOf(summary['minutesInSleepPeriod']) ?? Math.round((end - start) / 60_000),
    toFallAsleepMin: numberOf(summary['minutesToFallAsleep']),
    afterWakeMin: numberOf(summary['minutesAfterWakeUp']),
    awakenings: stage('AWAKE', 'count'),
    shortAwakenings: Array.isArray(s['shortAwakenings']) ? s['shortAwakenings'].length : null,
    stages: stages.length ? stages : null,
    // A night still being worked out says processed: false; one that doesn't say is taken as done.
    processed: meta['processed'] !== false,
  };
}

// Syncing ----------------------------------------------------------------------------

export interface SyncResult {
  from: string;
  to: string;
  days: number;
  sessions: number;
  sleeps: number;
  workouts: number;
  /** Parts that failed; the rest was still saved. */
  problems: string[];
}

/** Workouts read again on each sync for this long after they end, while the band's data settles. */
const SETTLE_MS = 36 * 3600_000;

/**
 * Reads days from..to (at most 14) from Google Health and saves them. Each part goes on its own,
 * so one the account doesn't have (no HRV yet) doesn't stop the rest.
 */
export async function syncRange(api: GoogleHealth, db: Database.Database, from: string, to: string, now = Date.now()): Promise<SyncResult> {
  const store = new WearableStore(db);
  const problems: string[] = [];
  const part = async <T>(name: string, fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn();
    } catch (error) {
      if (error instanceof ReconnectNeeded) throw error;
      problems.push(`${name}: ${(error as Error).message}`);
      return null;
    }
  };

  // Each day: calories, steps, time in zones, resting heart rate, HRV.
  const days = new Map<string, WearableDay>();
  const dayOf = (key: string) => {
    let d = days.get(key);
    if (!d) days.set(key, (d = { day: key, totalKcal: null, activeKcal: null, steps: null, restingHr: null, hrvMs: null, zones: null }));
    return d;
  };
  const inRange = (key: string | null): key is string => key !== null && key >= from && key <= to;
  const rollups: [string, (d: WearableDay, p: Obj) => void][] = [
    ['total-calories', (d, p) => (d.totalKcal = numberOf(obj(p['totalCalories'])['kcalSum']))],
    ['active-energy-burned', (d, p) => (d.activeKcal = numberOf(obj(p['activeEnergyBurned'])['kcalSum']))],
    ['steps', (d, p) => (d.steps = numberOf(obj(p['steps'])['countSum']))],
    ['time-in-heart-rate-zone', (d, p) => (d.zones = zonesOf(p['timeInHeartRateZone']))],
  ];
  for (const [type, put] of rollups) {
    const points = await part(type, () => api.dailyRollUp(type, from, to));
    for (const p of points ?? []) {
      const key = rollupDay(p);
      if (inRange(key)) put(dayOf(key), p);
    }
  }
  const dateFilter = (field: string) => `${field}.date >= "${from}" AND ${field}.date < "${addDays(to, 1)}"`;
  for (const p of (await part('resting heart rate', () => api.list('daily-resting-heart-rate', dateFilter('daily_resting_heart_rate')))) ?? []) {
    const v = obj(p['dailyRestingHeartRate']);
    const key = dayOfDate(v['date']);
    if (inRange(key)) dayOf(key).restingHr = numberOf(v['beatsPerMinute']);
  }
  for (const p of (await part('HRV', () => api.list('daily-heart-rate-variability', dateFilter('daily_heart_rate_variability')))) ?? []) {
    const v = obj(p['dailyHeartRateVariability']);
    const key = dayOfDate(v['date']);
    if (inRange(key)) dayOf(key).hrvMs = numberOf(v['averageHeartRateVariabilityMilliseconds']);
  }
  // Heart rate through each day, a minute at a time: the day's Zones 1–5.
  for (let key = from; key <= to; key = addDays(key, 1)) {
    const [y, m, d] = key.split('-').map(Number) as [number, number, number];
    const dayStart = new Date(y, m - 1, d).getTime();
    const dayEnd = Math.min(new Date(y, m - 1, d + 1).getTime(), now);
    if (dayEnd <= dayStart) continue;
    const series = await part(`heart rate on ${key}`, () => api.hrSeries(dayStart, dayEnd, 60));
    if (series) dayOf(key).series = series;
  }
  store.saveDays([...days.values()], now);

  // Where each zone starts, from the latest day that has them.
  const zoneDays = (await part('heart-rate zones', () => api.list('daily-heart-rate-zones', dateFilter('daily_heart_rate_zones')))) ?? [];
  const latestZones = zoneDays.map((p) => obj(p['dailyHeartRateZones'])).sort((a, b) => String(dayOfDate(b['date'])).localeCompare(String(dayOfDate(a['date']))))[0];
  if (latestZones && Array.isArray(latestZones['heartRateZones'])) {
    const bounds: ZoneBounds = {};
    for (const z of latestZones['heartRateZones'].map(obj)) {
      const zone = ZONE_OF[String(z['heartRateZoneType'] ?? '')];
      const [min, max] = [numberOf(z['minBeatsPerMinute']), numberOf(z['maxBeatsPerMinute'])];
      if (zone && min !== null && max !== null) bounds[zone] = { min, max };
    }
    if (Object.keys(bounds).length) db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(ZONE_BOUNDS_KEY, JSON.stringify(bounds));
  }

  // The band's exercise sessions and sleep (reconciled, so two devices don't count twice).
  const exercise = await part('exercise', () =>
    api.list('exercise', `exercise.interval.civil_start_time >= "${from}" AND exercise.interval.civil_start_time < "${addDays(to, 1)}"`, { reconcile: true, pageSize: 25 }),
  );
  const sessions = (exercise ?? []).map(parseSession).filter((s): s is WearableSession => s !== null && inRange(s.day));
  // Each session's heart rate, read once it has settled (a day and a half after it ends).
  const saved = store.sessionSeriesSaved(from, to);
  for (const session of sessions) {
    if (saved.has(session.id) && session.end + SETTLE_MS < now) continue;
    const series = await part(`heart rate in ${session.name ?? session.type ?? 'a session'}`, () => api.hrSeries(session.start, session.end, 10));
    if (series) session.series = series;
  }
  if (exercise) {
    store.replaceSessions(from, to, sessions, now);
    // Each finished walk, football game, run… goes into the day as a workout and an exercise
    // slot, so Today has it on its own. Gym work is left to the gym app.
    store.logSessionWorkouts(sessions, now);
  }
  const sleep = await part('sleep', () =>
    api.list('sleep', `sleep.interval.civil_end_time >= "${from}" AND sleep.interval.civil_end_time < "${addDays(to, 1)}"`, { reconcile: true, pageSize: 25 }),
  );
  const sleeps = (sleep ?? []).map(parseSleep).filter((s): s is WearableSleep => s !== null && inRange(s.day));
  if (sleep) {
    store.replaceSleep(from, to, sleeps, now);
    // Each finished night goes into the day as a Sleep entry, so Today has it on its own.
    store.logSleepEntries(sleeps, now);
  }

  // Heart rate, zones and calories over each workout logged here that has a start and a length.
  // One already read is read again only if its time changed or it ended lately.
  const timed = store.timedWorkouts(from, to).filter((w) => w.end <= now);
  const read = store.heartReadings(timed.map((w) => w.id));
  let workouts = 0;
  for (const w of timed) {
    const before = read.get(w.id);
    if (before && before.start === w.start && before.end === w.end && before.updated > w.end + SETTLE_MS) continue;
    const heart = await part(`workout ${w.id}`, () => workoutHeart(api, w.id, w.start, w.end));
    if (heart) {
      store.saveWorkoutHeart(heart, now);
      workouts++;
    }
  }
  return { from, to, days: days.size, sessions: sessions.length, sleeps: sleeps.length, workouts, problems };
}

/** Heart rate, time in zones and calories between start and end. */
export async function workoutHeart(api: GoogleHealth, workoutId: number, start: number, end: number): Promise<WorkoutHeart> {
  const [series, hr, zones, total, active] = await Promise.all([
    api.hrSeries(start, end, 10),
    api.rollUp('heart-rate', start, end),
    api.rollUp('time-in-heart-rate-zone', start, end),
    api.rollUp('total-calories', start, end),
    api.rollUp('active-energy-burned', start, end),
  ]);
  const hrs = hr.map((p) => obj(p['heartRate'])).filter((v) => numberOf(v['beatsPerMinuteAvg']) !== null);
  const fromSeries = hrStats(series);
  const sum = (points: Obj[], key: string) => {
    const values = points.map((p) => numberOf(obj(p[key])['kcalSum'])).filter((v): v is number => v !== null);
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  return {
    workoutId,
    start,
    end,
    totalKcal: sum(total, 'totalCalories'),
    activeKcal: sum(active, 'activeEnergyBurned'),
    avgHr: hrs.length ? hrs.reduce((s, v) => s + (numberOf(v['beatsPerMinuteAvg']) as number), 0) / hrs.length : fromSeries.avg,
    maxHr: hrs.length ? Math.max(...hrs.map((v) => numberOf(v['beatsPerMinuteMax']) ?? 0)) : fromSeries.max,
    zones: zones.reduce<Zones | null>((acc, p) => addZones(acc, zonesOf(p['timeInHeartRateZone'])), null),
    series,
  };
}

export const SYNCED_KEY = 'wearable.syncedUntil';
export const STATUS_KEY = 'wearable.status';

export interface SyncStatus {
  at: number;
  ok: boolean;
  message: string;
  reconnect?: boolean;
}

function readSetting(db: Database.Database, key: string): unknown {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  try {
    return row ? JSON.parse(row.value) : undefined;
  } catch {
    return undefined;
  }
}
const writeSetting = (db: Database.Database, key: string, value: unknown) => db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));

/**
 * One whole sync: from the day before the last one synced (the band's data for it may have
 * come in late) up to today, at most 14 days back. Writes how it went for the window to show.
 */
export async function syncGoogleHealth(dbFile: string, dir: string, options: { days?: number; fetch?: Fetch; now?: number } = {}): Promise<SyncResult> {
  const client = loadGoogleClient(dir);
  if (!client) throw new Error(`Fitbit sync is not set up: make ${join(dir, GOOGLE_HEALTH_FILE)} (README: "Fitbit")`);
  const token = loadToken(dir);
  if (!token) throw new ReconnectNeeded('Fitbit is not connected yet: run "raqib fitbit connect"');
  const now = options.now ?? Date.now();
  const db = new Database(dbFile, { fileMustExist: true });
  db.pragma('busy_timeout = 5000');
  try {
    const today = dayKey(now);
    const earliest = addDays(today, -(Math.min(options.days ?? MAX_DAYS, MAX_DAYS) - 1));
    const synced = readSetting(db, SYNCED_KEY);
    const from = options.days === undefined && typeof synced === 'string' && addDays(synced, -1) > earliest ? addDays(synced, -1) : earliest;
    const fetchImpl: Fetch = options.fetch ?? fetch;
    let offline = false;
    const api = new GoogleHealth(dir, client, token, async (url, init) => {
      try {
        return await fetchImpl(url, init);
      } catch (error) {
        offline = true;
        throw error;
      }
    });
    try {
      const result = await syncRange(api, db, from, today, now);
      // Days missed because the network was down are read again next time, not counted as synced.
      if (!offline) writeSetting(db, SYNCED_KEY, today);
      writeSetting(db, STATUS_KEY, { at: now, ok: result.problems.length === 0, message: result.problems.length ? result.problems.join('; ') : summary(result) } satisfies SyncStatus);
      return result;
    } catch (error) {
      writeSetting(db, STATUS_KEY, { at: now, ok: false, message: (error as Error).message, ...(error instanceof ReconnectNeeded ? { reconnect: true } : {}) } satisfies SyncStatus);
      throw error;
    }
  } finally {
    db.close();
  }
}

export const summary = (r: SyncResult) =>
  `${r.from}${r.from === r.to ? '' : ` to ${r.to}`}: ${r.days} day(s), ${r.sessions} band session(s), ${r.sleeps} sleep(s), ${r.workouts} workout(s) read`;

/** How often رقيب syncs on its own, and how soon opening the window may sync again. */
export const FITBIT_SYNC_EVERY_MS = 30 * 60_000;
export const FITBIT_SYNC_GAP_MS = 5 * 60_000;

/**
 * The sync as رقيب runs it: in the background, one at a time, and quietly off until
 * google-health.json and a sign-in exist. Failures go to the log and the window's status.
 */
export function fitbitSyncer(dbFile: string, dir: string, logger: Logger, now: () => number = Date.now, sync: typeof syncGoogleHealth = syncGoogleHealth) {
  let running = false;
  let lastStart = -Infinity;
  let lastError = '';
  return (why: string, gapMs = FITBIT_SYNC_GAP_MS): Promise<void> | null => {
    if (running || now() - lastStart < gapMs) return null;
    try {
      if (!loadGoogleClient(dir) || !loadToken(dir)) return null;
    } catch (error) {
      if (lastError !== (error as Error).message) logger.error('Fitbit sync is off', error);
      lastError = (error as Error).message;
      return null;
    }
    running = true;
    lastStart = now();
    return sync(dbFile, dir).then(
      (r) => {
        lastError = '';
        logger.info(`Fitbit sync (${why}): ${summary(r)}${r.problems.length ? `; not read: ${r.problems.join('; ')}` : ''}`);
      },
      (error: unknown) => {
        // The same failure every half hour says nothing new.
        if (lastError !== (error as Error).message) logger.error(`Fitbit sync (${why}) failed`, error);
        lastError = (error as Error).message;
      },
    ).finally(() => {
      running = false;
    });
  };
}

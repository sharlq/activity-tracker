import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import type { Fetch, GoogleToken } from './googleHealth.ts';
import { authUrl, GoogleHealth, loadGoogleClient, loadToken, parseSession, parseSleep, ReconnectNeeded, REDIRECT_URI, secondsOf, syncGoogleHealth, zonesOf } from './googleHealth.ts';
import { Journal } from './journal.ts';
import { buildHeart, heartSessions } from './uiHeart.ts';
import { ZONE_BOUNDS_KEY } from './wearable.ts';

const CLIENT = { clientId: 'abc.apps.googleusercontent.com', clientSecret: 'secret-secret' };

function folder(): string {
  return mkdtempSync(join(tmpdir(), 'google-health-'));
}

/** A fetch that answers from a function of (method, path, body), recording each call. */
function fakeFetch(answer: (method: string, url: URL, body: unknown) => { status?: number; body: unknown }) {
  const calls: { method: string; url: URL; body: unknown }[] = [];
  const f: Fetch = async (url, init) => {
    const u = new URL(url);
    const body = init?.body ? (u.hostname === 'oauth2.googleapis.com' ? Object.fromEntries(new URLSearchParams(init.body)) : JSON.parse(init.body)) : undefined;
    calls.push({ method: init?.method ?? 'GET', url: u, body });
    const a = answer(init?.method ?? 'GET', u, body);
    const status = a.status ?? 200;
    return { ok: status < 400, status, json: async () => a.body, text: async () => JSON.stringify(a.body) };
  };
  return { f, calls };
}

test('loadGoogleClient: no file is off; flat or as Google downloads it; a bad one says what is wrong', () => {
  const dir = folder();
  try {
    assert.equal(loadGoogleClient(dir), null);
    writeFileSync(join(dir, 'google-health.json'), JSON.stringify(CLIENT));
    assert.deepEqual(loadGoogleClient(dir), CLIENT);
    writeFileSync(join(dir, 'google-health.json'), JSON.stringify({ installed: { client_id: CLIENT.clientId, client_secret: CLIENT.clientSecret } }));
    assert.deepEqual(loadGoogleClient(dir), CLIENT);
    writeFileSync(join(dir, 'google-health.json'), JSON.stringify({ clientId: 'nope', clientSecret: 'x' }));
    assert.throws(() => loadGoogleClient(dir), /clientId/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('authUrl: asks for offline read access to the three areas, back to the loopback address, with PKCE', () => {
  const url = new URL(authUrl(CLIENT, 'st', 'verifier'));
  assert.equal(url.searchParams.get('redirect_uri'), REDIRECT_URI);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.match(url.searchParams.get('scope') ?? '', /activity_and_fitness\.readonly .*health_metrics_and_measurements\.readonly .*sleep\.readonly/);
});

test('reading the answers: durations, zones (old and new names), sessions and sleep', () => {
  assert.equal(secondsOf('1800s'), 1800);
  assert.equal(secondsOf('3.5s'), 3.5);
  assert.deepEqual(zonesOf({ timeInHeartRateZones: [{ heartRateZone: 'LIGHT', duration: '600s' }, { heartRateZone: 'CARDIO', duration: '120s' }, { heartRateZone: 'PEAK', duration: '30s' }] }), { light: 600, moderate: 0, vigorous: 120, peak: 30 });
  assert.equal(zonesOf({}), null);

  const session = parseSession({
    dataPointName: 'users/me/dataTypes/exercise/dataPoints/1',
    exercise: {
      interval: { startTime: '2026-11-25T14:45:00Z', endTime: '2026-11-25T16:15:00Z' },
      exerciseType: 'SOCCER',
      displayName: 'Football',
      activeDuration: '5100s',
      metricsSummary: { caloriesKcal: 812.5, averageHeartRateBeatsPerMinute: '148', activeZoneMinutes: '96', heartRateZoneDurations: { lightTime: '900s', moderateTime: '1800s', vigorousTime: '2100s', peakTime: '300s' } },
    },
  });
  assert.equal(session?.name, 'Football');
  assert.equal(session?.kcal, 812.5);
  assert.equal(session?.avgHr, 148);
  assert.deepEqual(session?.zones, { light: 900, moderate: 1800, vigorous: 2100, peak: 300 });
  assert.equal(parseSession({ exercise: { interval: {} } }), null);

  const sleep = parseSleep({
    dataPointName: 's1',
    sleep: {
      interval: { startTime: '2026-11-24T20:30:00Z', endTime: '2026-11-25T04:00:00Z' },
      summary: { minutesAsleep: '412', minutesAwake: '38', stagesSummary: [{ type: 'DEEP', minutes: '70' }, { type: 'REM', minutes: '95' }, { type: 'LIGHT', minutes: '247' }] },
      metadata: { mainSleep: true },
    },
  });
  assert.equal(sleep?.asleepMin, 412);
  assert.equal(sleep?.deepMin, 70);
  assert.equal(sleep?.main, true);
});

test('the access token is refreshed when it runs out, and a revoked sign-in asks to connect again', async () => {
  const dir = folder();
  try {
    const token: GoogleToken = { refreshToken: 'r1', accessToken: 'old', expiresAt: 0, connectedAt: 0 };
    const { f, calls } = fakeFetch((_m, url) => (url.hostname === 'oauth2.googleapis.com' ? { body: { access_token: 'new', expires_in: 3599, refresh_token_expires_in: 600 } } : { body: { dataPoints: [] } }));
    const api = new GoogleHealth(dir, CLIENT, token, f, () => 1_000_000);
    await api.call('GET', '/dataTypes/steps/dataPoints');
    assert.equal(calls[0]?.url.hostname, 'oauth2.googleapis.com');
    assert.equal((calls[0]?.body as Record<string, string>)['grant_type'], 'refresh_token');
    assert.equal(loadToken(dir)?.accessToken, 'new');
    assert.equal(loadToken(dir)?.refreshExpiresAt, 1_000_000 + 600_000);

    const revoked = fakeFetch(() => ({ status: 400, body: { error: 'invalid_grant' } }));
    await assert.rejects(new GoogleHealth(dir, CLIENT, { ...token, expiresAt: 0 }, revoked.f).call('GET', '/x'), ReconnectNeeded);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a busy answer is tried again after a wait, and pages are followed to the end', async () => {
  const dir = folder();
  try {
    let busy = 1;
    const { f, calls } = fakeFetch((_m, url) => {
      if (busy-- > 0) return { status: 429, body: {} };
      return url.searchParams.get('pageToken') ? { body: { dataPoints: [{ n: 2 }], nextPageToken: '' } } : { body: { dataPoints: [{ n: 1 }], nextPageToken: 'p2' } };
    });
    const waits: number[] = [];
    const api = new GoogleHealth(dir, CLIENT, { refreshToken: 'r', accessToken: 'a', expiresAt: Infinity, connectedAt: 0 }, f, Date.now, async (ms) => void waits.push(ms));
    const points = await api.list('steps', 'x');
    assert.deepEqual(points, [{ n: 1 }, { n: 2 }]);
    assert.equal(waits.length, 1);
    assert.equal(calls.length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('syncGoogleHealth: saves days, sessions, sleep, zone bounds and each workout’s heart rate', async () => {
  const dir = folder();
  try {
    writeFileSync(join(dir, 'google-health.json'), JSON.stringify(CLIENT));
    writeFileSync(join(dir, 'google-health-token.json'), JSON.stringify({ refreshToken: 'r', accessToken: 'a', expiresAt: Date.now() + 3600_000, connectedAt: 0 }));
    const dbFile = join(dir, 'data.db');
    const journal = new Journal(dbFile);
    const now = new Date(2026, 10, 25, 22, 0).getTime();
    const start = new Date(2026, 10, 25, 17, 0).getTime();
    const gym = journal.addWorkout({ day: '2026-11-25', start, name: 'Upper A', kind: 'strength', minutes: 60, calories: null, note: null, source: 'manual', externalId: null });
    journal.set('wearable.maxHr', 190);
    journal.addWorkout({ day: '2026-11-25', start: null, name: 'Stretching', kind: 'other', minutes: 15, calories: null, note: null, source: 'manual', externalId: null });
    journal.close();

    const civil = { date: { year: 2026, month: 11, day: 25 } };
    const { f, calls } = fakeFetch((method, url, body) => {
      const type = /dataTypes\/([^/]+)\/dataPoints/.exec(url.pathname)?.[1];
      if (url.pathname.endsWith(':dailyRollUp')) {
        const value = { 'total-calories': { totalCalories: { kcalSum: 2650 } }, 'active-energy-burned': { activeEnergyBurned: { kcalSum: 780 } }, steps: { steps: { countSum: '9120' } }, 'time-in-heart-rate-zone': { timeInHeartRateZone: { timeInHeartRateZones: [{ heartRateZone: 'LIGHT', duration: '3000s' }, { heartRateZone: 'MODERATE', duration: '1500s' }] } } }[type as string];
        return { body: { rollupDataPoints: [{ civilStartTime: civil, ...value }] } };
      }
      if (url.pathname.endsWith(':rollUp')) {
        const { range, windowSize } = body as { range: { startTime: string; endTime: string }; windowSize: string };
        const from = Date.parse(range.startTime);
        // The heart rate a few seconds at a time: half an hour at 140 bpm, then 175 to the end.
        if (windowSize === '10s') {
          const points = Array.from({ length: Math.round((Date.parse(range.endTime) - from) / 10_000) }, (_, i) => ({ startTime: new Date(from + i * 10_000).toISOString(), heartRate: { beatsPerMinuteAvg: i < 180 ? 140 : 175 } }));
          return { body: { rollupDataPoints: points.reverse() } };
        }
        // Through the day, a minute at a time: only the football hour and a half, at 160.
        if (windowSize === '60s') {
          const football = new Date(2026, 10, 25, 18, 30).getTime();
          return { body: { rollupDataPoints: Array.from({ length: 90 }, (_, i) => ({ startTime: new Date(football + i * 60_000).toISOString(), heartRate: { beatsPerMinuteAvg: 160 } })) } };
        }
        assert.equal(from, start);
        assert.equal(Date.parse(range.endTime), start + 3600_000);
        const value = { 'heart-rate': { heartRate: { beatsPerMinuteAvg: 121, beatsPerMinuteMax: 163, beatsPerMinuteMin: 80 } }, 'time-in-heart-rate-zone': { timeInHeartRateZone: { timeInHeartRateZones: [{ heartRateZone: 'MODERATE', duration: '1800s' }, { heartRateZone: 'VIGOROUS', duration: '600s' }] } }, 'total-calories': { totalCalories: { kcalSum: 410 } }, 'active-energy-burned': { activeEnergyBurned: { kcalSum: 290 } } }[type as string];
        return { body: { rollupDataPoints: [{ startTime: range.startTime, endTime: range.endTime, ...value }] } };
      }
      if (type === 'daily-resting-heart-rate') return { body: { dataPoints: [{ dailyRestingHeartRate: { date: civil.date, beatsPerMinute: '58' } }] } };
      if (type === 'daily-heart-rate-variability') return { body: { dataPoints: [{ dailyHeartRateVariability: { date: civil.date, averageHeartRateVariabilityMilliseconds: 47.2 } }] } };
      if (type === 'daily-heart-rate-zones') return { body: { dataPoints: [{ dailyHeartRateZones: { date: civil.date, heartRateZones: [{ heartRateZoneType: 'MODERATE', minBeatsPerMinute: '113', maxBeatsPerMinute: '137' }] } }] } };
      if (type === 'exercise') {
        assert.ok(url.pathname.endsWith(':reconcile'));
        return { body: { dataPoints: [
          { dataPointName: 'e1', exercise: { interval: { startTime: new Date(start + 120_000).toISOString(), endTime: new Date(start + 3_540_000).toISOString() }, exerciseType: 'WEIGHTLIFTING', metricsSummary: { caloriesKcal: 380 } } },
          { dataPointName: 'e2', exercise: { interval: { startTime: new Date(2026, 10, 25, 18, 30).toISOString(), endTime: new Date(2026, 10, 25, 20, 0).toISOString() }, exerciseType: 'SOCCER', metricsSummary: { caloriesKcal: 820 } } },
        ] } };
      }
      if (type === 'sleep') return { body: { dataPoints: [{ dataPointName: 's1', sleep: { interval: { startTime: new Date(2026, 10, 24, 23, 0).toISOString(), endTime: new Date(2026, 10, 25, 6, 0).toISOString() }, summary: { minutesAsleep: '390' }, metadata: { mainSleep: true } } }] } };
      throw new Error(`unexpected ${method} ${url}`);
    });

    const r = await syncGoogleHealth(dbFile, dir, { fetch: f, now, days: 1 });
    assert.deepEqual(r.problems, []);
    assert.equal(r.sessions, 2);
    assert.equal(r.workouts, 1);
    assert.ok(calls.every((c) => c.url.hostname === 'health.googleapis.com'));

    const j = new Journal(dbFile);
    const [{ series: _series, ...day } = { series: null }] = j.wearable.days('2026-11-25', '2026-11-25');
    assert.deepEqual(day, { day: '2026-11-25', totalKcal: 2650, activeKcal: 780, steps: 9120, restingHr: 58, hrvMs: 47.2, zones: { light: 3000, moderate: 1500, vigorous: 0, peak: 0 } });
    assert.deepEqual(j.get(ZONE_BOUNDS_KEY), { moderate: { min: 113, max: 137 } });
    assert.equal(j.wearable.sleep('2026-11-25', '2026-11-25')[0]?.asleepMin, 390);
    const heart = j.wearable.workoutHearts('2026-11-25', '2026-11-25').get(gym.id);
    assert.deepEqual([heart?.avgHr, heart?.maxHr, heart?.totalKcal, heart?.zones?.vigorous], [121, 163, 410, 600]);

    // The band's weightlifting joins the gym workout; the football stands on its own; the untimed one is named.
    // Zones 1–5 from max heart rate 190: 140 bpm is Zone 3 (74%), 175 is Zone 5 (92%), 160 is Zone 4 (84%).
    const daySeries = j.wearable.days('2026-11-25', '2026-11-25')[0]?.series ?? null;
    const joined = heartSessions(j.workouts('2026-11-25'), j.wearable.workoutHearts('2026-11-25', '2026-11-25'), j.wearable.sessions('2026-11-25', '2026-11-25'), 190, daySeries);
    assert.deepEqual(joined.sessions.map((s) => [s.name, s.workoutId !== null, s.band?.id ?? null, s.kcal]), [['Upper A', true, 'e1', 380], ['Soccer', false, 'e2', 820]]);
    assert.deepEqual(joined.sessions[0]?.zones, [0, 0, 1800, 0, 1800]);
    assert.deepEqual(joined.sessions[1]?.zones, [0, 0, 1800, 0, 3600], 'the band session’s own heart rate, 90 min long');
    assert.deepEqual(buildHeart(j, '2026-11-25', dir).today?.zones, [0, 0, 0, 5400, 0]);
    assert.deepEqual(joined.untimed, ['Stretching']);
    j.close();

    // Syncing again leaves the settled workout alone, and a session gone from the band goes here too.
    const again = await syncGoogleHealth(dbFile, dir, { fetch: f, now: now + 48 * 3600_000, days: 3 });
    // Its last reading came within a day and a half of its end, so it's read once more.
    assert.equal(again.workouts, 1);
    const db = new Database(dbFile);
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM wearable_sessions').get() as { n: number }).n, 2);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('one part failing leaves the rest saved, and says which', async () => {
  const dir = folder();
  try {
    writeFileSync(join(dir, 'google-health.json'), JSON.stringify(CLIENT));
    writeFileSync(join(dir, 'google-health-token.json'), JSON.stringify({ refreshToken: 'r', accessToken: 'a', expiresAt: Date.now() + 3600_000, connectedAt: 0 }));
    const dbFile = join(dir, 'data.db');
    new Journal(dbFile).close();
    const now = new Date(2026, 10, 25, 22, 0).getTime();
    const { f } = fakeFetch((_m, url) => {
      if (url.pathname.includes('daily-heart-rate-variability')) return { status: 403, body: { error: { message: 'scope missing' } } };
      if (url.pathname.endsWith(':dailyRollUp')) return { body: { rollupDataPoints: url.pathname.includes('/steps/') ? [{ civilStartTime: { date: { year: 2026, month: 11, day: 25 } }, steps: { countSum: '500' } }] : [] } };
      return { body: { dataPoints: [] } };
    });
    const r = await syncGoogleHealth(dbFile, dir, { fetch: f, now, days: 1 });
    assert.equal(r.problems.length, 1);
    assert.match(r.problems[0] ?? '', /^HRV: .*403.*scope missing/);
    const j = new Journal(dbFile);
    assert.equal(j.wearable.days('2026-11-25', '2026-11-25')[0]?.steps, 500);
    j.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

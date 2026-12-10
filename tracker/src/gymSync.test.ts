import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { convexMutation, GYM_SYNC_GAP_MS, gymSyncer, loadGymTarget, restFrom } from './gymSync.ts';
import { Logger } from './logger.ts';

const KEY = 'k'.repeat(24);

function folder(): string {
  return mkdtempSync(join(tmpdir(), 'gym-sync-'));
}

test('loadGymTarget: no file is off, a good file is read, a bad one says what is wrong', () => {
  const dir = folder();
  try {
    assert.equal(loadGymTarget(dir), null);
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ url: 'https://a-b-1.convex.cloud/', syncKey: KEY }));
    assert.deepEqual(loadGymTarget(dir), { url: 'https://a-b-1.convex.cloud', syncKey: KEY });
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ url: 'https://a.convex.cloud', syncKey: 'short' }));
    assert.throws(() => loadGymTarget(dir), /syncKey/);
    writeFileSync(join(dir, 'gym-sync.json'), '{ nope');
    assert.throws(() => loadGymTarget(dir), /not valid JSON/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('restFrom: the note first, then the kind of lift', () => {
  assert.equal(restFrom('Cable Row', 'rest 2–3 min', false), 150);
  assert.equal(restFrom('Barbell Bench Press', null, false), 150);
  assert.equal(restFrom('Barbell Row', null, true), 90);
  assert.equal(restFrom('Lateral Raise', null, false), 90);
});

test('convexMutation: sends the key with the args, and turns an error into a throw', async () => {
  const calls: { url: string; body: unknown }[] = [];
  const answer = (body: unknown, status = 200) => async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: status === 200, status, json: async () => body };
  };
  const target = { url: 'https://x.convex.cloud', syncKey: KEY };
  assert.deepEqual(await convexMutation(target, 'sync:pushWorkouts', { workouts: [] }, answer({ status: 'success', value: { added: 0 } })), { added: 0 });
  assert.deepEqual(calls[0], { url: 'https://x.convex.cloud/api/mutation', body: { path: 'sync:pushWorkouts', args: { key: KEY, workouts: [] }, format: 'json' } });
  await assert.rejects(convexMutation(target, 'sync:pushPlan', {}, answer({ status: 'error', errorMessage: 'Wrong sync key' }, 560)), /Wrong sync key/);
});

test('gymSyncer: off without the file, then once at a time and at most once per gap', async () => {
  const dir = folder();
  try {
    let at = 0;
    let pushes = 0;
    const logger = new Logger({ file: join(dir, 'log.txt'), echo: false });
    const sync = gymSyncer(join(dir, 'data.db'), dir, logger, () => at, async () => {
      pushes++;
      return { rides: 0, apps: 0, pulled: 0, removed: 0, planPushed: false, workouts: 1, added: 0, updated: 0 };
    });
    assert.equal(sync('start'), null);
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ url: 'https://a.convex.cloud', syncKey: KEY }));
    const first = sync('start');
    assert.ok(first);
    assert.equal(sync('window opened'), null); // still running
    await first;
    at += GYM_SYNC_GAP_MS - 1;
    assert.equal(sync('window opened'), null); // too soon
    at += 1;
    await sync('window opened');
    assert.equal(pushes, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pullFromGym: saves phone workouts, replaces changed ones, drops deleted ones, and leaves PC ones alone', async () => {
  const { pullFromGym, collectForGym, GYM_PULLED_KEY } = await import('./gymSync.ts');
  const { Store } = await import('./store.ts');
  const Database = (await import('better-sqlite3')).default;
  const dir = folder();
  const file = join(dir, 'data.db');
  try {
    new Store(file).close();
    const w = (num: number, updatedAt: number, extra: Record<string, unknown> = {}) => ({
      num, day: '2026-11-17', start: 1_000_000, end: 1_000_000 + 45 * 60_000, name: 'Upper A', kind: 'strength', minutes: null, calories: null,
      note: null, source: 'manual', externalId: null, planDayNum: 100_000_002, createdAt: 1, updatedAt, origin: 'gym',
      sets: [{ num: num + 1, exercise: 'Bench Press', position: 1, setNo: 1, reps: 8, weight: 60, rpe: null, seconds: null, distance: null, flag: null, at: 5 }],
      logs: [{ exercise: 'Bench Press', formReset: false, note: 'easy' }], ...extra,
    });
    const answers = [[w(100_000_010, 10), w(5, 11)], [w(100_000_010, 20, { name: 'Upper B' })], [w(100_000_010, 30, { deleted: true, sets: [], logs: [] })]];
    const asked: number[] = [];
    const fake = async (_url: string, init: { body: string }) => {
      asked.push((JSON.parse(init.body) as { args: { since: number } }).args.since);
      const value = answers.shift() ?? [];
      return { ok: true, status: 200, json: async () => ({ status: 'success', value }) };
    };
    const target = { url: 'https://x.convex.cloud', syncKey: KEY };
    assert.deepEqual(await pullFromGym(file, target, { fetch: fake }), { saved: 1, removed: 0 });
    const db = new Database(file, { readonly: true });
    const row = db.prepare('SELECT name, minutes, source FROM workouts WHERE id = 100000010').get();
    assert.deepEqual(row, { name: 'Upper A', minutes: 45, source: 'gym' });
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM workouts WHERE id = 5').get() as { n: number }).n, 0);
    assert.deepEqual(db.prepare('SELECT weight_kg, logged_ms FROM workout_sets WHERE workout_id = 100000010').get(), { weight_kg: 60, logged_ms: 5 });
    db.close();
    // Pulled ones aren't pushed back up.
    assert.equal(collectForGym(file).workouts.some((x) => x.num >= 100_000_000), false);
    await pullFromGym(file, target, { fetch: fake });
    const db2 = new Database(file, { readonly: true });
    assert.equal((db2.prepare('SELECT name FROM workouts WHERE id = 100000010').get() as { name: string }).name, 'Upper B');
    db2.close();
    assert.deepEqual(await pullFromGym(file, target, { fetch: fake }), { saved: 0, removed: 1 });
    assert.deepEqual(asked, [0, 11, 20]);
    const db3 = new Database(file, { readonly: true });
    assert.equal((db3.prepare('SELECT COUNT(*) AS n FROM workout_sets WHERE workout_id = 100000010').get() as { n: number }).n, 0);
    assert.equal((db3.prepare('SELECT value FROM settings WHERE key = ?').get(GYM_PULLED_KEY) as { value: string }).value, '30');
    db3.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('applyGymWorkouts: a session finished on the phone is logged as a Gym training slot, once, and follows the workout', async () => {
  const { applyGymWorkouts } = await import('./gymSync.ts');
  const { Store } = await import('./store.ts');
  const Database = (await import('better-sqlite3')).default;
  const dir = folder();
  const file = join(dir, 'data.db');
  try {
    new Store(file).close();
    const start = 1_000_000_000;
    const w = (num: number, updatedAt: number, extra: Record<string, unknown> = {}) => ({
      num, day: '2026-11-17', start, end: start + 60 * 60_000, name: 'Upper A', kind: 'strength', minutes: null, calories: null,
      note: null, source: 'manual', externalId: null, planDayNum: null, createdAt: 1, updatedAt, origin: 'gym', sets: [], logs: [], ...extra,
    });
    const slots = () => {
      const db = new Database(file, { readonly: true });
      try {
        return db.prepare('SELECT start_ms, end_ms, label, category, workout_id FROM entries ORDER BY id').all();
      } finally {
        db.close();
      }
    };
    // Not finished yet: no slot.
    applyGymWorkouts(file, [w(100_000_001, 1, { end: null })]);
    assert.deepEqual(slots(), []);
    // Finished: one slot, and syncing it again adds no second one.
    applyGymWorkouts(file, [w(100_000_001, 2)]);
    applyGymWorkouts(file, [w(100_000_001, 3)]);
    assert.deepEqual(slots(), [{ start_ms: start, end_ms: start + 3_600_000, label: 'Gym training', category: 'exercise', workout_id: 100_000_001 }]);
    // Finished later: the slot moves with it.
    applyGymWorkouts(file, [w(100_000_001, 4, { end: start + 75 * 60_000 })]);
    assert.deepEqual(slots().map((s) => (s as { end_ms: number }).end_ms), [start + 75 * 60_000]);
    // Deleted on the phone: the slot goes too.
    applyGymWorkouts(file, [w(100_000_001, 5, { deleted: true })]);
    assert.deepEqual(slots(), []);
    // Already logged by hand as exercise over that time: left alone, nothing added.
    const db = new Database(file);
    db.prepare('INSERT INTO entries (start_ms, end_ms, label, category, created_ms) VALUES (?, ?, ?, ?, ?)').run(start - 10 * 60_000, start + 30 * 60_000, 'Gym', 'exercise', 1);
    db.close();
    applyGymWorkouts(file, [w(100_000_002, 6)]);
    assert.deepEqual(slots().map((s) => (s as { label: string }).label), ['Gym']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('car rides from the gym app become Car entries, once, across pulls', async () => {
  const { Journal } = await import('./journal.ts');
  const { applyRideEvents, pullRidesFromGym } = await import('./gymSync.ts');
  const dir = mkdtempSync(join(tmpdir(), 'gym-rides-'));
  const dbFile = join(dir, 'data.db');
  new Journal(dbFile).close();
  try {
    const t = (hm: string) => Date.parse(`2026-12-10T${hm}:00+03:00`);
    const now = t('18:00');
    // Morning ride, and an evening one whose end hasn't come yet.
    const first = applyRideEvents(dbFile, [
      { kind: 'start', at: t('07:30'), receivedAt: t('07:30') },
      { kind: 'end', at: t('07:55'), receivedAt: t('07:55') },
      { kind: 'start', at: t('17:40'), receivedAt: t('17:40') },
    ], now);
    assert.deepEqual(first, { added: 1, until: t('17:40') });

    // The next pull asks only for what came after, and finishes the evening ride.
    const asked: number[] = [];
    const fetchImpl = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { path: string; args: { since: number } };
      asked.push(body.args.since);
      return new Response(JSON.stringify({ status: 'success', value: [{ kind: 'end', at: t('17:58'), receivedAt: t('17:58') }] }));
    }) as unknown as typeof fetch;
    assert.equal(await pullRidesFromGym(dbFile, { url: 'https://x.convex.cloud', syncKey: 'k'.repeat(20) }, { fetch: fetchImpl }), 1);
    assert.deepEqual(asked, [t('17:40')]);

    // Sending the same events again adds nothing.
    applyRideEvents(dbFile, [{ kind: 'start', at: t('07:30'), receivedAt: t('07:30') }, { kind: 'end', at: t('07:55'), receivedAt: t('07:55') }], now);
    const journal = new Journal(dbFile);
    const cars = journal.entriesBetween(t("00:00"), t("23:59"));
    journal.close();
    assert.deepEqual(cars.map((e) => [e.start, e.end, e.label, e.category]), [
      [t('07:25'), t('08:00'), 'Car', 'commute'],
      [t('17:35'), t('18:03'), 'Car', 'commute'],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('phone app events from the gym app become Phone entries', async () => {
  const { Journal } = await import('./journal.ts');
  const { applyAppEvents } = await import('./gymSync.ts');
  const dir = mkdtempSync(join(tmpdir(), 'gym-apps-'));
  const dbFile = join(dir, 'data.db');
  new Journal(dbFile).close();
  try {
    const t = (hm: string) => Date.parse(`2026-12-10T${hm}:00+03:00`);
    const r = applyAppEvents(dbFile, [
      { app: 'Instagram', kind: 'open', at: t('21:00'), receivedAt: t('21:00') },
      { app: 'Instagram', kind: 'close', at: t('21:12'), receivedAt: t('21:12') },
    ], t('22:00'));
    assert.deepEqual(r, { added: 1, until: t('21:12') });
    const journal = new Journal(dbFile);
    const got = journal.entriesBetween(t('00:00'), t('23:59')).map((e) => [e.label, e.category, e.end - e.start]);
    journal.close();
    assert.deepEqual(got, [['Phone: Instagram', 'social media', 12 * 60_000]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a phone app session split across two pulls is joined back up', async () => {
  const { Journal } = await import('./journal.ts');
  const { applyAppEvents } = await import('./gymSync.ts');
  const dir = mkdtempSync(join(tmpdir(), 'gym-apps-join-'));
  const dbFile = join(dir, 'data.db');
  new Journal(dbFile).close();
  try {
    const t = (hms: string) => Date.parse(`2026-12-10T${hms}+03:00`);
    applyAppEvents(dbFile, [
      { app: 'Instagram', kind: 'open', at: t('19:07:15'), receivedAt: t('19:07:15') },
      { app: 'Instagram', kind: 'close', at: t('19:09:27'), receivedAt: t('19:09:27') },
    ], t('19:10:00'));
    applyAppEvents(dbFile, [
      { app: 'Instagram', kind: 'open', at: t('19:09:39'), receivedAt: t('19:09:39') },
      { app: 'Instagram', kind: 'close', at: t('19:18:46'), receivedAt: t('19:18:46') },
    ], t('19:20:00'));
    const journal = new Journal(dbFile);
    const got = journal.entriesBetween(t('00:00:00'), t('23:59:00')).map((e) => [e.label, e.start, e.end]);
    journal.close();
    assert.deepEqual(got, [['Phone: Instagram', t('19:07:15'), t('19:18:46')]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('car rides with a short stop between them, sent in two pulls, become one padded entry', async () => {
  const { Journal } = await import('./journal.ts');
  const { applyRideEvents } = await import('./gymSync.ts');
  const dir = mkdtempSync(join(tmpdir(), 'gym-rides-stop-'));
  const dbFile = join(dir, 'data.db');
  new Journal(dbFile).close();
  try {
    const t = (hm: string) => Date.parse(`2026-12-10T${hm}:00+03:00`);
    applyRideEvents(dbFile, [{ kind: 'start', at: t('07:30'), receivedAt: t('07:30') }, { kind: 'end', at: t('07:55'), receivedAt: t('07:55') }], t('08:00'));
    // An eight-minute stop: the padded rides overlap, so they join.
    applyRideEvents(dbFile, [{ kind: 'start', at: t('08:03'), receivedAt: t('08:03') }, { kind: 'end', at: t('08:30'), receivedAt: t('08:30') }], t('09:00'));
    // A long stop later: a ride of its own.
    applyRideEvents(dbFile, [{ kind: 'start', at: t('10:00'), receivedAt: t('10:00') }, { kind: 'end', at: t('10:20'), receivedAt: t('10:20') }], t('11:00'));
    // Sent again: nothing changes.
    applyRideEvents(dbFile, [{ kind: 'start', at: t('08:03'), receivedAt: t('12:00') }, { kind: 'end', at: t('08:30'), receivedAt: t('12:00') }], t('12:00'));
    const journal = new Journal(dbFile);
    const got = journal.entriesBetween(t('00:00'), t('23:59')).map((e) => [e.start, e.end]);
    journal.close();
    assert.deepEqual(got, [[t('07:25'), t('08:35')], [t('09:55'), t('10:25')]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

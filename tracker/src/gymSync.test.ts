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
    const { Store } = await import('./store.ts');
    new Store(join(dir, 'data.db')).close();
    let at = 0;
    let pushes = 0;
    const logger = new Logger({ file: join(dir, 'log.txt'), echo: false });
    const sync = gymSyncer(join(dir, 'data.db'), dir, logger, () => at, async () => {
      pushes++;
      return { fixes: 0, rides: 0, apps: 0, pulled: 0, removed: 0, planPushed: false, workouts: 1, added: 0, updated: 0 };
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

test('delayed pulls retain valid rides and phone sessions across pages, but reject overlong pairs', async () => {
  const { Journal } = await import('./journal.ts');
  const { applyAppEvents, applyRideEvents } = await import('./gymSync.ts');
  const dir = folder();
  const file = join(dir, 'data.db');
  const journal = new Journal(file);
  try {
    const hour = 3_600_000;
    const start = Date.parse('2026-12-10T17:40:00+03:00');
    const now = start + 8 * 24 * hour;
    for (const [offset, length, expected] of [[0, 18, 1], [24, 13 * 60, 0]] as const) {
      const at = start + offset * hour;
      const end = at + length * 60_000;
      applyRideEvents(file, [{ kind: 'start', at, receivedAt: at }], now);
      applyAppEvents(file, [{ app: 'Maps', kind: 'open', at, receivedAt: at }], now);
      applyRideEvents(file, [], now);
      applyAppEvents(file, [], now);
      assert.equal(applyRideEvents(file, [{ kind: 'end', at: end, receivedAt: end }], now).added, expected);
      assert.equal(applyAppEvents(file, [{ app: 'Maps', kind: 'close', at: end, receivedAt: end }], now).added, expected);
    }
    const entries = journal.entriesBetween(start - hour, now);
    assert.deepEqual(entries.map((e) => [e.label, (e.end - e.start) / 60_000]), [['Car', 28], ['Phone: Maps', 18]]);
  } finally {
    journal.close();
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

test('corrections to a phone workout survive a pull, wait for a gym app that cannot take them, then go up once', async () => {
  const { pullFromGym, sendSetFixes, pushToGym } = await import('./gymSync.ts');
  const { Journal } = await import('./journal.ts');
  const { Store } = await import('./store.ts');
  const { SET_FIXES_KEY } = await import('./setFixes.ts');
  const dir = folder();
  const file = join(dir, 'data.db');
  const set = (num: number, setNo: number, reps: number, weight: number) => ({ num, exercise: 'Leg Extension', position: 1, setNo, reps, weight, rpe: null, seconds: null, distance: null, flag: null, at: 5 });
  const workout = {
    num: 100_000_010, day: '2026-12-06', start: 1, end: 2, name: 'Lower A', kind: 'strength', minutes: 40, calories: null, note: null, source: 'manual', externalId: null,
    planDayNum: 2, createdAt: 1, updatedAt: 10, origin: 'gym', logs: [], sets: [set(100_000_011, 1, 9, 15), set(100_000_012, 2, 10, 25), set(100_000_013, 3, 11, 25)],
  };
  let knowsFixes = false;
  const sent: { path: string; args: { fixes?: unknown } }[] = [];
  const fake = async (_url: string, init: { body: string }) => {
    const call = JSON.parse(init.body) as (typeof sent)[number];
    sent.push(call);
    if (call.path === 'sync:fixSets' && !knowsFixes) return { ok: true, status: 200, json: async () => ({ status: 'error', errorMessage: 'Could not find public function' }) };
    return { ok: true, status: 200, json: async () => ({ status: 'success', value: call.path === 'sync:changedSince' ? [workout] : call.path === 'sync:pushPlan' ? { planPushed: false } : call.path === 'sync:pushWorkouts' ? { added: 0, updated: 0 } : [] }) };
  };
  const target = { url: 'https://x.convex.cloud', syncKey: KEY };
  new Store(file).close();
  const journal = new Journal(file);
  try {
    await pullFromGym(file, target, { fetch: fake });
    // The first set was really 25 kg, the last was never done, and one was missed.
    const fixed = journal.fixSets(100_000_010, 'Leg Extension', [{ id: 100_000_011, weight: 25, reps: 9 }, { id: null, weight: 25, reps: 8 }], [100_000_013]);
    const shape = () => journal.workout(100_000_010)?.sets.map((s) => [s.setNo, s.reps, s.weight]);
    const want = [[1, 9, 25], [2, 10, 25], [3, 8, 25]];
    assert.deepEqual(shape(), want);
    assert.ok((fixed?.sets.at(-1)?.id ?? Infinity) < 100_000_000);

    assert.equal((await pushToGym(file, target, { fetch: fake })).fixes, null);
    assert.deepEqual(shape(), want);
    assert.equal((journal.get(SET_FIXES_KEY) as unknown[]).length, 1);

    // It was really the football day, and the day before: the time of day stays, here and after a pull.
    const football = journal.planDays().find((d) => d.alternativeTo);
    assert.ok(football);
    journal.moveWorkout(100_000_010, { day: '2026-12-05', planDay: football });
    const head = () => {
      const w = journal.workout(100_000_010);
      return [w?.day, w?.start, w?.name, w?.planDayId];
    };
    const day = 86_400_000;
    assert.deepEqual(head(), ['2026-12-05', 1 - day, football.name, football.id]);
    await pushToGym(file, target, { fetch: fake });
    assert.deepEqual(head(), ['2026-12-05', 1 - day, football.name, football.id]);
    assert.deepEqual(shape(), want);
    assert.deepEqual(journal.entriesBetween(-2 * day, 10).map((e) => [e.start, e.end]), [[1 - day, 2 - day]]);

    knowsFixes = true;
    assert.equal(await sendSetFixes(file, target, { fetch: fake }), 1);
    assert.deepEqual(journal.get(SET_FIXES_KEY), []);
    assert.equal(await sendSetFixes(file, target, { fetch: fake }), 0);
    assert.equal(sent.filter((c) => c.path === 'sync:fixSets').length, 3);
    // Once the phone has them, the football day comes back under the phone's own id.
    workout.planDayNum = 100_000_900;
    workout.name = football.name;
    await pullFromGym(file, target, { fetch: fake });
    assert.equal(journal.workout(100_000_010)?.planDayId, football.id);
  } finally {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('workouts and sets logged on the PC keep below the phone ids, go up, and survive later pulls', async () => {
  const { applyGymWorkouts, collectForGym } = await import('./gymSync.ts');
  const { Journal } = await import('./journal.ts');
  const { Store } = await import('./store.ts');
  const dir = folder();
  const file = join(dir, 'data.db');
  const phone = (num: number, updatedAt: number) => ({
    num, day: '2026-12-06', start: null, end: null, name: 'Lower A', kind: 'strength', minutes: 40, calories: null, note: null, source: 'manual', externalId: null,
    planDayNum: null, createdAt: 1, updatedAt, origin: 'gym', logs: [],
    sets: [1, 2].map((i) => ({ num: num + i, exercise: 'Leg Extension', position: 1, setNo: i, reps: 9, weight: 25, rpe: null, seconds: null, distance: null, flag: null, at: 5 })),
  });
  const made = (name: string, externalId: string | null = null) => ({ day: '2026-12-07', start: null, name, kind: 'strength' as const, minutes: 30, calories: null, note: null, source: externalId ? 'caliber' : 'manual', externalId });
  const set = (reps: number) => ({ reps, weight: 60, rpe: null, seconds: null, distance: null });
  new Store(file).close();
  const journal = new Journal(file);
  try {
    applyGymWorkouts(file, [phone(100_000_010, 10)]);
    const first = journal.addWorkout(made('Upper A'));
    journal.addSets(first.id, 'Bench Press', [set(8), set(7)]);
    journal.saveImported([{ workout: made('Upper B', 'x1'), exercises: [{ name: 'Cable Row', sets: [set(10)] }] }]);
    const mine = journal.workouts('2026-12-07');
    assert.deepEqual(mine.map((w) => [w.id, w.name, w.sets.map((s) => s.id)]), [[1, 'Upper A', [1, 2]], [2, 'Upper B', [3]]]);
    assert.deepEqual(collectForGym(file).workouts.map((w) => [w.num, w.sets.map((s) => s.num)]), [[1, [1, 2]], [2, [3]]]);

    // The numbers SQLite would have picked, now used by the phone.
    applyGymWorkouts(file, [phone(100_000_010, 20), phone(100_000_011, 21), phone(100_000_013, 22)].map((w, i) => (i === 1 ? { ...w, sets: [] } : w)));
    assert.deepEqual(journal.workouts('2026-12-07'), mine);
    assert.equal(journal.workouts('2026-12-06').length, 3);
  } finally {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sets added on the PC to a phone workout survive a pull and wait to go up; taking them back does too', async () => {
  const { applyGymWorkouts } = await import('./gymSync.ts');
  const { Journal } = await import('./journal.ts');
  const { Store } = await import('./store.ts');
  const { SET_FIXES_KEY, applySetFix, fixesFrom } = await import('./setFixes.ts');
  const dir = folder();
  const file = join(dir, 'data.db');
  const id = 100_000_010;
  const phone = (updatedAt: number) => ({
    num: id, day: '2026-12-06', start: null, end: null, name: 'Lower A', kind: 'strength', minutes: 40, calories: null, note: null, source: 'manual', externalId: null,
    planDayNum: null, createdAt: 1, updatedAt, origin: 'gym', logs: [],
    sets: [{ num: id + 1, exercise: 'Leg Extension', position: 1, setNo: 1, reps: 9, weight: 25, rpe: null, seconds: null, distance: null, flag: null, at: 5 }],
  });
  new Store(file).close();
  const journal = new Journal(file);
  const sets = () => journal.workout(id)?.sets.map((s) => [s.id, s.exercise, s.position, s.setNo, s.reps, s.weight, s.rpe, s.seconds]);
  const waiting = () => fixesFrom(journal.get(SET_FIXES_KEY));
  try {
    applyGymWorkouts(file, [phone(10)]);
    journal.addSets(id, 'leg extension', [{ reps: 8, weight: 25, rpe: 9, seconds: null, distance: null }]);
    journal.addSets(id, 'Plank', [{ reps: null, weight: null, rpe: null, seconds: 60, distance: null }]);
    const want = [[id + 1, 'Leg Extension', 1, 1, 9, 25, null, null], [1, 'Leg Extension', 1, 2, 8, 25, 9, null], [2, 'Plank', 2, 1, null, null, null, 60]];
    assert.deepEqual(sets(), want);
    applyGymWorkouts(file, [phone(20)]);
    assert.deepEqual(sets(), want);
    // What the phone makes of it is the same, also when it's sent twice.
    const [fix] = waiting();
    assert.ok(fix);
    const there = applySetFix(phone(20).sets, fix);
    assert.deepEqual(there.map((s) => [s.num, s.exercise, s.position, s.setNo, s.reps, s.weight, s.rpe, s.seconds]), want);
    assert.deepEqual(applySetFix(there, fix), there);

    // Correcting an added set keeps its effort rating.
    journal.fixSets(id, 'Leg Extension', [{ id: 1, weight: 30, reps: 7 }], []);
    applyGymWorkouts(file, [phone(30)]);
    assert.deepEqual(sets()?.[1], [1, 'Leg Extension', 1, 2, 7, 30, 9, null]);

    // Taken back: gone here after a pull, and on the phone if it already had it.
    journal.deleteSet(2);
    applyGymWorkouts(file, [phone(40)]);
    assert.deepEqual(sets()?.map((s) => s[0]), [id + 1, 1]);
    assert.deepEqual(waiting().map((f) => applySetFix(there, f).map((s) => s.num)), [[id + 1, 1]]);

    // The whole-workout deletion supersedes individual corrections.
    journal.deleteWorkout(id);
    assert.deepEqual(waiting(), []);
  } finally {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a recorder that knows nothing of deletions cannot bring a workout back or break the next deletion', async () => {
  const { Journal } = await import('./journal.ts');
  const { default: Database } = await import('better-sqlite3');
  const dir = folder();
  const file = join(dir, 'data.db');
  const journal = new Journal(file);
  const db = new Database(file);
  try {
    const id = 100_000_020;
    // What the version before deleted_workouts runs for a workout pulled from the phone.
    const pull = db.transaction((num: number) => {
      db.prepare('DELETE FROM workout_sets WHERE workout_id = ?').run(num);
      db.prepare('DELETE FROM workouts WHERE id = ?').run(num);
      db.prepare("INSERT INTO workouts (id, day, name, source, created_ms) VALUES (?, '2026-12-06', 'Legs', 'gym', 42)").run(num);
      db.prepare("INSERT INTO workout_sets (id, workout_id, position, exercise, set_no) VALUES (?, ?, 1, 'Squat', 1)").run(num + 1, num);
      db.prepare("INSERT OR REPLACE INTO exercise_logs (workout_id, exercise) VALUES (?, 'Squat')").run(num);
      db.prepare("INSERT INTO entries (start_ms, end_ms, label, created_ms, workout_id) VALUES (1, 2, 'Gym training', 3, ?)").run(num);
    });
    pull(id);
    assert.equal(journal.workout(id)?.sets.length, 1);
    assert.equal(journal.deleteWorkout(id), true);
    pull(id);
    assert.equal(journal.workout(id), null);
    assert.deepEqual(journal.entriesBetween(0, 10), []);
    pull(id + 10);
    assert.equal(journal.workout(id + 10)?.sets.length, 1);

    const old = db.prepare("INSERT INTO workouts (id, day, name, created_ms) VALUES (1, '2026-12-06', 'Walk', ?)");
    const deletions = () => db.prepare('SELECT id, created_ms AS at, acknowledged FROM deleted_workouts WHERE id = 1').all();
    old.run(50);
    assert.equal(journal.deleteWorkout(1), true);
    old.run(60);
    assert.deepEqual(deletions(), []);
    assert.equal(journal.deleteWorkout(1), true);
    assert.deepEqual(deletions(), [{ id: 1, at: 60, acknowledged: 0 }]);
  } finally {
    db.close();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('desktop removals survive offline edits, a restart, acknowledgement and stale pulls', async () => {
  const { applyGymWorkouts, sendWorkoutDeletions } = await import('./gymSync.ts');
  const { Journal } = await import('./journal.ts');
  const { SET_FIXES_KEY } = await import('./setFixes.ts');
  const dir = folder();
  const file = join(dir, 'data.db');
  const id = 100_000_020;
  const start = 1_000_000_000;
  const phone = {
    num: id, day: '2026-12-06', start, end: start + 3_600_000, name: 'Legs', kind: 'strength', minutes: 60,
    calories: null, note: null, source: 'manual', externalId: null, planDayNum: null, createdAt: 42, updatedAt: 100, origin: 'gym', logs: [],
    sets: [1, 2].map((n) => ({ num: id + n, exercise: 'Squat', position: 1, setNo: n, reps: 8, weight: 30, rpe: null, seconds: null, distance: null, flag: null, at: start })),
  };
  let journal = new Journal(file);
  try {
    applyGymWorkouts(file, [phone]);
    journal.addEntry({ start, end: start + 600_000, label: 'Warm up', category: 'exercise' });
    const labels = () => journal.entriesBetween(start, phone.end).map((e) => e.label).sort();
    assert.deepEqual(labels(), ['Gym training', 'Warm up']);
    assert.equal(journal.deleteSet(id + 1)?.sets[0]?.setNo, 1);
    assert.deepEqual(journal.get(SET_FIXES_KEY), [{ workoutId: id, sets: [], removed: [id + 1] }]);
    applyGymWorkouts(file, [{ ...phone, updatedAt: 110 }]);
    assert.deepEqual(journal.workout(id)?.sets.map((s) => s.id), [id + 2]);
    assert.equal(journal.deleteWorkout(id), true);
    assert.equal(journal.deleteWorkout(id), false);
    assert.deepEqual(labels(), ['Warm up']);
    journal.close();
    journal = new Journal(file);
    const target = { url: 'https://example.invalid', syncKey: KEY };
    await assert.rejects(sendWorkoutDeletions(file, target, { fetch: async () => { throw Error('offline'); } }), /offline/);
    applyGymWorkouts(file, [phone, { ...phone, updatedAt: 200 }]);
    assert.equal(journal.workout(id), null);
    assert.deepEqual(labels(), ['Warm up']);
    const send = (value: number[]) => sendWorkoutDeletions(file, target, { fetch: async (_, init) => {
      const { path, args } = JSON.parse(init.body);
      assert.equal(path, 'sync:deleteWorkouts');
      assert.deepEqual(args.deletions, [{ num: id, createdAt: 42 }]);
      return { ok: true, status: 200, json: async () => ({ status: 'success', value }) };
    } });
    await assert.rejects(send([]), /mismatch/);
    assert.equal(await send([id]), 1);
    assert.equal(await send([id]), 0);
    assert.equal(applyGymWorkouts(file, [phone]).saved, 0);
    assert.deepEqual(labels(), ['Warm up']);
    const local = { day: phone.day, name: 'Local', kind: 'strength' as const, minutes: 5, start, source: 'manual', note: null, calories: null, externalId: null };
    const first = journal.addWorkout(local);
    journal.deleteWorkout(first.id);
    assert.ok(journal.addWorkout(local).id > first.id);
  } finally {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('23:55 local time overrides the event cooldown, survives restarts, catches up and retries', async () => {
  const { Store } = await import('./store.ts');
  const dir = folder();
  const file = join(dir, 'data.db');
  const logger = new Logger({ file: join(dir, 'log.txt'), echo: false });
  try {
    new Store(file).close();
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ url: 'https://a.convex.cloud', syncKey: KEY }));
    let at = new Date(2026, 11, 23, 23, 54).getTime();
    let attempts = 0;
    let events = 0;
    const create = () => gymSyncer(file, dir, logger, () => at, async (_file, _target, options) => {
      if (options?.eventsOnly) events++;
      else if (++attempts === 2) throw Error('offline');
      return { fixes: 0, rides: 0, apps: 0, pulled: 0, removed: 0, planPushed: false, workouts: 0, added: 0, updated: 0 };
    });
    const sync = create();
    await sync('start');
    assert.deepEqual([events, attempts], [1, 0]);
    at += 60_000;
    await sync('timer');
    await create()('start');
    assert.deepEqual([events, attempts], [2, 1]);
    at = new Date(2026, 11, 25, 9, 0).getTime();
    const resume = create();
    await resume('start');
    assert.equal(attempts, 2);
    at += 60_000;
    assert.equal(resume('timer'), null);
    at += GYM_SYNC_GAP_MS;
    await resume('timer');
    await create()('start');
    assert.equal(attempts, 3);
    at = new Date(2026, 11, 25, 23, 55).getTime();
    await resume('timer');
    assert.equal(attempts, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('only changed PC workouts are sent, a failed batch resumes and event imports never send workouts', async () => {
  const { Store } = await import('./store.ts');
  const { Journal } = await import('./journal.ts');
  const { pushToGym } = await import('./gymSync.ts');
  const dir = folder();
  const file = join(dir, 'data.db');
  const target = { url: 'https://a.convex.cloud', syncKey: KEY };
  const calls: string[] = [];
  const batches: number[][] = [];
  let fail = true;
  const fake = async (_url: string, init: { body: string }) => {
    const { path, args } = JSON.parse(init.body);
    calls.push(path);
    if (path === 'sync:pushWorkouts') {
      batches.push(args.workouts.map((row: { num: number }) => row.num));
      if (fail && batches.length === 2) throw Error('lost connection');
    }
    const value = path === 'sync:pushPlan' ? { planPushed: false } : path === 'sync:pushWorkouts' ? { added: 0, updated: 0 } : [];
    return { ok: true, status: 200, json: async () => ({ status: 'success', value }) };
  };
  new Store(file).close();
  const journal = new Journal(file);
  try {
    for (let i = 0; i < 41; i++) journal.addWorkout({ day: '2026-12-01', start: null, name: 'Upper', kind: 'strength', minutes: 20, calories: null, note: null, source: 'manual', externalId: null });
    const run = (full = false) => pushToGym(file, target, { fetch: fake, full });
    await pushToGym(file, target, { fetch: fake, eventsOnly: true });
    assert.deepEqual(calls, ['rides:ridesSince', 'rides:appsSince']);
    await assert.rejects(run(), /lost connection/);
    fail = false;
    assert.equal((await run()).workouts, 1);
    assert.deepEqual(batches.map(b => b.length), [40, 1, 1]);
    assert.equal((await run()).workouts, 0);
    journal.addSets(1, 'Press', [{ weight: 20, reps: 10, rpe: null, seconds: null, distance: null }]);
    assert.equal((await run()).workouts, 1);
    assert.deepEqual(batches.at(-1), [1]);
    assert.equal(calls.filter(c => c === 'sync:pushPlan').length, 1);
    assert.equal((await run(true)).workouts, 41);
    assert.equal((await pushToGym(file, { ...target, url: 'https://b.convex.cloud' }, { fetch: fake })).workouts, 41);
  } finally {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

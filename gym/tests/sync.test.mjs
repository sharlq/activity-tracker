import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runnerImport } from 'vite';

// Exercise the actual Convex handlers offline. The in-memory database implements
// just the index lookups, filters and writes these handlers use.
const { module: { combineToday } } = await runnerImport('./src/today.ts');
const { module: strength } = await runnerImport('./convex/strength.ts');
const { module: training } = await runnerImport('./convex/training.ts');
const { module: sync } = await runnerImport('./convex/sync.ts');
const { module: { SetQueue, requestId, forDay } } = await runnerImport('./src/setQueue.ts');
const key = process.env.GYM_KEY = 'test-gym-only';
const syncKey = process.env.SYNC_KEY = 'test-sync-only-000000000';
const date = '2026-12-19';
const log = { key, date, exerciseNum: 4, weight: 10, reps: 8, at: 100 };

function fixture() {
  const tables = new Map();
  const rows = (name) => {
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name);
  };
  let id = 0;
  const db = {
    insert(name, data) {
      const row = { ...structuredClone(data), _id: ++id };
      rows(name).push(row);
      return row._id;
    },
    delete(id) { for (const list of tables.values()) { const i = list.findIndex(r => r._id === id); if (i >= 0) list.splice(i, 1); } },
    get(id) { return [...tables.values()].flat().find((r) => r._id === id); },
    patch(id, data) { Object.assign(this.get(id), structuredClone(data)); },
    replace(id, data) {
      const r = this.get(id);
      for (const k of Object.keys(r)) if (k !== '_id') delete r[k];
      this.patch(id, data);
    },
    reads: [],
    query(name) {
      let list = rows(name);
      return {
        withIndex(_, select) {
          const range = {};
          for (const [op, compare] of Object.entries({
            eq: (a,b) => a === b, gt: (a,b) => a > b, lt: (a,b) => a < b, gte: (a,b) => a >= b, lte: (a,b) => a <= b,
          })) range[op] = (k, v) => { list = list.filter(r => compare(r[k], v)); return range; };
          select(range);
          db.reads.push([name, _, list.length]);
          return this;
        },
        filter(fn) {
          list = list.filter((r) => fn({ field: (k) => r[k], eq: (a, b) => a === b, neq: (a, b) => a !== b }));
          return this;
        },
        unique() { assert.ok(list.length <= 1); return list[0] ?? null; },
        first: () => list[0] ?? null,
        collect: () => [...list],
        take: (n) => list.slice(0, n),
      };
    },
  };
  db.insert('plans', { num: 1, name: 'Main', active: true });
  db.insert('planDays', { num: 3, planNum: 1, name: 'Upper', position: 1 });
  db.insert('planExercises', { num: 4, dayNum: 3, name: 'Press', sets: 3, active: true, aliases: [], goals: [], repMin: 8, repMax: 10, step: 2 });
  return { db };
}

function phone() {
  const data = new Map();
  return () => ({
    get length() { return data.size; },
    key: (i) => [...data.keys()][i],
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  });
}

function tap(at) {
  return { at, requestId: requestId(), date, dayNum: 3, name: 'Press', exerciseNum: 4, weight: 10, reps: 8 };
}

test('a past workout and its recap use the adjusted target known that day', async () => {
  const ctx = fixture();
  ctx.db.insert('planDays', { num: 5, planNum: 1, name: 'Lower', position: 2 });
  const sessions = [[9, 8, 8], [8, 8, 8], [8, 8, 9], [9, 9, 8, 6], [10, 10, 10]];
  sessions.forEach((reps, i) => {
    const sets = reps.map((count, j) => ({ num: i * 10 + j, exercise: 'Press', reps: count, weight: i === 4 ? 20 : 10, position: 1, setNo: j + 1, at: null }));
    ctx.db.insert('workouts', { num: i + 1, day: '2026-12-1' + i, name: 'Upper', source: 'manual', origin: 'pc', kind: 'strength', planDayNum: 3, start: null, end: null, sets, logs: [], createdAt: i });
  });
  const early = await training.today._handler(ctx, { key, date: '2026-12-09' });
  assert.equal(early.next, 3);
  assert.equal(early.exercises[0].last, null);
  const today = await training.today._handler(ctx, { key, date: '2026-12-13' });
  const press = today.exercises[0];
  assert.deepEqual([press.last.day, press.planSets, press.sets, press.logged.length], ['2026-12-12', 3, 4, 4]);
  const summary = await training.summary._handler(ctx, { key, workoutNum: 4 });
  assert.equal(summary.totals.plannedSets, press.sets);
  assert.equal(summary.exercises[0].next.nextSets, 4);
});

test('two offline taps survive closing, reconnect and a lost acknowledgement exactly once', async () => {
  const ctx = fixture();
  const store = phone();
  const offline = new SetQueue('home', store);
  offline.add(tap(100));
  offline.add(tap(200));
  assert.equal(new SetQueue('other', store).rows.length, 0);
  const reopened = new SetQueue('home', store);
  assert.deepEqual(reopened.rows, offline.rows);
  assert.equal(forDay(reopened.rows, date, 3).length, 2);
  assert.equal(forDay(reopened.rows, date, 4).length, 0);
  assert.equal(forDay(reopened.rows, '2026-12-20', 3).length, 0);
  const send = ({ name, ...row }) => training.logSet._handler(ctx, { key, ...row });
  const [first, second] = reopened.rows;
  await reopened.send(first, async (row) => {
    await send(row);
    throw Error('lost reply');
  }, String);
  assert.match(reopened.failed.get(first.requestId), /lost reply/);
  await reopened.send(second, send, String);
  const retry = new SetQueue('home', store);
  assert.deepEqual(retry.rows, [first]);
  const [receipt, duplicate] = await Promise.all([retry.send(first, send, String), retry.send(first, send, String)]);
  assert.equal(duplicate, undefined);
  assert.deepEqual(receipt, await send(first));
  assert.equal(new SetQueue('home', store).rows.length, 0);
  assert.ok(new SetQueue('home', store).lastSaved > 0);
  const workout = ctx.db.query('workouts').unique();
  assert.deepEqual(workout.sets.map((s) => [s.at, s.setNo]), [[100, 1], [200, 2]]);
  assert.equal(ctx.db.query('setReceipts').collect().length, 2);
  await training.deleteSet._handler(ctx, { key, ...receipt });
  assert.deepEqual(await send(first), receipt);
  assert.deepEqual(workout.sets.map((s) => s.at), [200]);
  await assert.rejects(send({ ...first, requestId: requestId(), dayNum: 77 }), /exercise changed/);
  await assert.rejects(send({ ...first, requestId: requestId(), expectedWorkout: 123 }), /removed/);
  await assert.rejects(training.logSet._handler(ctx, { ...first, key: 'wrong' }), /wrong key/);
});

test('pending sets remain separate across tabs and storage problems are visible', () => {
  const storage = phone();
  const a = new SetQueue('home', storage);
  const b = new SetQueue('home', storage);
  const one = tap(110);
  const two = tap(210);
  a.add(one);
  b.add(two);
  a.remove(one.requestId);
  storage().setItem(a.prefix + 'damaged', '{');
  a.reload();
  assert.deepEqual(a.rows, [two]);
  assert.equal(a.storageError, true);
  const blocked = new SetQueue('home', () => { throw new Error('no storage'); });
  assert.throws(() => blocked.add(one), /no storage/);
  assert.equal(blocked.storageError, true);
  assert.equal(blocked.rows.length, 0);
});

test('PC sessions are visible on the phone but no phone write can modify them between pushes', async () => {
  const ctx = fixture();
  const set = { num: 1, exercise: 'Press', reps: 8, weight: 10, position: 1, setNo: 1, at: 10 };
  const w = { num: 2, origin: 'pc', planDayNum: 3, day: date, name: 'Upper', kind: 'strength', start: 1, end: null, sets: [set], logs: [], createdAt: 1, updatedAt: 1 };
  const push = () => sync.pushWorkouts._handler(ctx, { key: syncKey, workouts: [w] });
  await push();
  const view = await training.today._handler(ctx, { key, date });
  assert.equal(view.workout.origin, 'pc');
  const args = { key, workoutNum: w.num, setNum: set.num };
  for (const [fn, data] of [
    [training.logSet, log], [training.deleteSet, args], [training.editSet, { ...args, reps: 9 }],
    [training.restoreSet, { ...args, set }], [training.finish, { ...args, end: 1234 }],
  ]) await assert.rejects(fn._handler(ctx, data), /PC/);
  assert.equal(await training.endRest._handler(ctx, { key, date, at: 200 }), null);
  assert.deepEqual(await push(), { added: 0, updated: 0 });
  assert.deepEqual(ctx.db.query('workouts').unique().sets, [set]);
  const remove = (createdAt) => sync.deleteWorkouts._handler(ctx, { key: syncKey, deletions: [{ num: w.num, createdAt }] });
  assert.deepEqual(await remove(7), []);
  assert.deepEqual(await remove(1), [2]);
  await push();
  assert.equal(ctx.db.query('workouts').unique().deleted, true);
});

test('phone sets survive repeat sync and a PC deletion cannot be undone by a stale phone', async () => {
  const ctx = fixture();
  const { workoutNum, setNum } = await training.logSet._handler(ctx, log);
  await training.logSet._handler(ctx, { ...log, at: 200 });
  const pull = () => sync.changedSince._handler(ctx, { key: syncKey, since: 0 });
  const [w] = await pull();
  assert.equal(w.sets.length, 2);
  const fixes = [{ workoutId: workoutNum, sets: [], removed: [setNum] }];
  for (let i = 0; i < 2; i++) {
    await sync.fixSets._handler(ctx, { key: syncKey, fixes });
    assert.deepEqual((await pull())[0].sets.map((s) => [s.num, s.setNo]), [[w.sets[1].num, 1]]);
  }
  const deletions = [{ num: workoutNum, createdAt: w.createdAt }];
  for (let i = 0; i < 2; i++) assert.deepEqual(await sync.deleteWorkouts._handler(ctx, { key: syncKey, deletions }), [workoutNum]);
  await assert.rejects(training.restoreSet._handler(ctx, { key, workoutNum, set: w.sets[0] }), /deleted/);
  assert.equal((await pull())[0].deleted, true);
});

test('split subscriptions match the original plan, rotation and set feedback without rereading history', async () => {
  const ctx = fixture();
  ctx.db.insert('planDays', { num: 5, planNum: 1, name: 'Lower', position: 2 });
  ctx.db.insert('planExercises', { ...ctx.db.query('planExercises').first(), num: 6, dayNum: 5, name: 'Squat' });
  await training.logSet._handler(ctx, { ...log, date: '2026-12-18' });
  const history = await training.recommendations._handler(ctx, { key, date });
  assert.equal(history.base.day.id, 5);
  const compare = async (dayNum) => {
    const args = { key, date, dayNum };
    const expected = await training.today._handler(ctx, args);
    ctx.db.reads.length = 0;
    const live = await training.activeWorkout._handler(ctx, { key, date });
    assert.deepEqual(ctx.db.reads.filter(r => r[0] === 'workouts'), [['workouts', 'by_day', ctx.db.query('workouts').collect().filter(w => w.day === date).length]]);
    assert.deepEqual(combineToday(history, live, dayNum), expected);
  };
  await compare();
  await compare(3);
  const saved = await training.logSet._handler(ctx, log);
  await training.editSet._handler(ctx, { key, ...saved, reps: 11, rpe: 8 });
  await training.endRest._handler(ctx, { key, date, at: 120 });
  await compare();
  await compare(5);
  await training.logSet._handler(ctx, { ...log, exerciseNum: 6 });
  await compare();
  await compare(3);
  assert.deepEqual(await training.recommendations._handler(ctx, { key, date }), history);
});

test('finished reports share one history read, respect changed inputs and invalidate on corrections', async () => {
  const ctx = fixture();
  const saved = await training.logSet._handler(ctx, log);
  const args = { key, workoutNum: saved.workoutNum };
  const scoreArgs = { key, date, bodyweight: 72 };
  await training.finish._handler(ctx, { ...args, end: 60100 });
  const summary = () => training.summary._handler(ctx, args);
  const scores = () => strength.scores._handler(ctx, scoreArgs);
  const prepare = () => training.prepareReports._handler(ctx, { ...args, bodyweight: 72 });
  const expected = [await summary(), await scores()];
  ctx.db.reads.length = 0;
  await prepare();
  assert.equal(ctx.db.query('reports').collect().length, 2);
  assert.equal(ctx.db.reads.filter(r => r[1] === 'by_day' && r[0] === 'workouts').length, 1);
  ctx.db.reads.length = 0;
  assert.deepEqual([await summary(), await scores()], expected);
  assert.ok(!ctx.db.reads.some(r => r[0] === 'workouts' && r[1] === 'by_day'));
  ctx.db.insert('weighIns', { day: date, weight: 78 });
  assert.equal((await scores()).bodyweight, 78);
  ctx.db.patch(ctx.db.query('planExercises').first()._id, { repMax: 12 });
  assert.equal((await summary()).exercises[0].repRange, '8\u201312');
  await training.logSet._handler(ctx, { ...log, date: '2026-12-20' });
  assert.equal(ctx.db.query('reports').collect().length, 2);
  await training.editSet._handler(ctx, { ...saved, key, reps: 9 });
  assert.equal(ctx.db.query('reports').collect().length, 0);
  assert.equal((await summary()).totals.reps, 9);
  await prepare();
  await sync.deleteWorkouts._handler(ctx, { key: syncKey, deletions: [{ num: saved.workoutNum, createdAt: ctx.db.query('workouts').first().createdAt }] });
  assert.equal(ctx.db.query('reports').collect().length, 0);
  await assert.rejects(summary(), /no such workout/);
});

test('an unchanged plan push leaves body data and settings intact', async () => {
  const ctx = fixture();
  const args = { key: syncKey, days: [], exercises: [], checkpoints: [], bodyGoals: [], weighIns: [{ day: date, weight: 73 }], settings: [{ key: 'height', value: 172 }] };
  await sync.pushPlan._handler(ctx, args);
  const ids = () => ['weighIns', 'settings'].map(t => ctx.db.query(t).first()._id);
  const first = ids();
  await sync.pushPlan._handler(ctx, args);
  assert.deepEqual(ids(), first);
  await sync.pushPlan._handler(ctx, { ...args, weighIns: [] });
  assert.equal(ctx.db.query('weighIns').collect().length, 0);
  assert.equal(ctx.db.query('settings').first()._id, first[1]);
});

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApi, listen } from './api.ts';
import { DEFAULT_CONFIG } from './config.ts';
import { collectForGym } from './gymSync.ts';
import { Journal } from './journal.ts';
import { Logger } from './logger.ts';
import { Store } from './store.ts';
import { cookieValue, createUi } from './ui.ts';

const TOKEN = 'f'.repeat(64);
const TODAY = '2026-11-10';
const NOW = new Date(2026, 10, 10, 20, 0).getTime();

describe('training plan routes in the window', () => {
  let dir: string;
  let journal: Journal;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'raqib-ui-training-'));
    const db = join(dir, 'data.db');
    new Store(db).close();
    journal = new Journal(db);
    const logger = new Logger({ file: join(dir, 'ui.log') });
    const ui = createUi({ journal, dbPath: db, config: DEFAULT_CONFIG, logger, token: TOKEN, now: () => NOW, testReminder: async () => {}, testEvening: async () => {} });
    server = createApi(TOKEN, { onTab: () => {}, onEditor: () => {}, ui }, logger);
    port = await listen(server, 0);
  });
  afterEach(() => {
    server.close();
    server.closeAllConnections();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const headers = { cookie: `raqib=${cookieValue(TOKEN)}`, 'x-raqib': '1', 'content-type': 'application/json' };
  function call<T = any>(path: string, method = 'GET', body?: unknown) {
    return new Promise<{ status: number; json: T }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: `/v1/ui${path}`, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, json: (text ? JSON.parse(text) : null) as T }));
      });
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  it('serves the weekly exercise breakdown locally with gym sync turned off', async () => {
    journal.set('privacy.off.gym', true);
    const { status, json } = await call('/training/plans?source=pc');
    assert.equal(status, 200);
    assert.equal(json.source, 'pc');
    assert.equal(json.phoneAvailable, false);
    assert.ok(json.plans[0].days.length > 0);
    assert.ok(json.plans[0].load.muscles.some((m: { muscle: string; total: number }) => m.muscle === 'Tibialis' && m.total > 0));
  });

  it('scores strength for the bodyweight and draws the body figure', async () => {
    const plan = (await call('/training/plan')).json;
    const squat = plan.exercises.find((e: { exercise: { name: string } }) => e.exercise.name === 'Barbell Squat');
    await call('/training/sets', 'POST', { date: '2026-11-09', exerciseId: squat.exercise.id, weight: 120, reps: 1 });
    assert.equal((await call(`/training/strength?date=${TODAY}`)).json.scores.bodyweight, null);
    journal.setWeighIn({ day: '2026-11-09', weight: 80, bodyFat: null, waist: null });
    const s = (await call(`/training/strength?date=${TODAY}`)).json;
    // 120 × 1 is a 124 kg 1RM, 1.55 × bodyweight: just past Intermediate.
    const quads = s.scores.groups.find((g: { id: string }) => g.id === 'quads');
    assert.equal(quads.score, 307);
    assert.equal(quads.level, 'Intermediate');
    assert.ok(s.planLifts.some((l: { group: string; id: number; day: string }) =>
      l.group === 'quads' && l.id === squat.exercise.id && l.day));
    assert.ok(s.planLifts.some((l: { group: string; name: string }) =>
      l.group === 'tibialis' && l.name === 'Seated Kettlebell Tibialis Raise'));
    assert.equal(s.scores.upper, null);
    assert.match(s.figure, /data-group="quads" d="[^"]+"><title>Quads: 307 · Intermediate<\/title>/);
    assert.match(s.figure, /class="bf-m bf-l3" data-group="quads"/);
    assert.match(s.figure, /class="bf-m bf-none" data-group="chest"/);
    assert.equal(s.balance.pairs.find((p: { id: string }) => p.id === 'upper-lower').status, 'unknown');
    assert.equal((await call(`/training/strength?date=${TODAY}&standards=women`)).json.standards, 'women');
  });

  it('seeds the plan, suggests from history, and gives a verdict as sets are logged', async () => {
    const plan = (await call('/training/plan')).json;
    assert.deepEqual(plan.days.map((d: { name: string }) => d.name), ['Upper A', 'Lower A', 'Upper B', 'Lower B', 'Lower B · Football']);
    // 28 seeded, plus the seated calf machine and the tibialis raise (calfWork.ts), plus the
    // football day's 12 (footballWork.ts).
    assert.equal(plan.exercises.length, 42);
    const squat = plan.exercises.find((e: { exercise: { name: string } }) => e.exercise.name === 'Barbell Squat');
    assert.equal(squat.suggestedLabel, '85 kg');
    assert.deepEqual(squat.exercise.goals.map((g: { weight: number }) => g.weight), [85, 90, 95, 100, 102.5]);
    const pullUp = plan.exercises.find((e: { exercise: { name: string } }) => e.exercise.name === 'Pull-Up');
    assert.equal(pullUp.suggestedLabel, 'BW');

    // An earlier squat session, logged on its plan day: 85 × 10/9/8 earns more weight.
    const id = squat.exercise.id;
    for (const reps of [10, 9, 8]) await call('/training/sets', 'POST', { date: '2026-11-07', exerciseId: id, weight: 85, reps });
    const lowerA = (await call(`/training/today?date=${TODAY}&day=${squat.exercise.dayId}`)).json;
    const today = lowerA.exercises.find((x: { state: { exercise: { id: number } } }) => x.state.exercise.id === id);
    assert.equal(today.state.suggestedLabel, '87.5 kg');
    assert.equal(today.state.suggestion.verdict.kind, 'ADD_WEIGHT');
    assert.equal(today.state.comparedWith, 'plan day');

    // Today, one set at a time: the verdict shows straight away.
    const first = (await call('/training/sets', 'POST', { date: TODAY, exerciseId: id, weight: 87.5, reps: 5 })).json;
    assert.equal(first.now.kind, 'TOO_HEAVY');
    assert.equal(first.logged.length, 1);
    await call('/training/logs', 'PUT', { date: TODAY, exerciseId: id, formReset: true, note: 'Knees caved' });
    const after = (await call(`/training/today?date=${TODAY}&day=${squat.exercise.dayId}`)).json;
    const again = after.exercises.find((x: { state: { exercise: { id: number } } }) => x.state.exercise.id === id);
    assert.equal(again.formReset, true);
    assert.equal(again.note, 'Knees caved');
    // Today's sets aren't what today's suggestion is made from.
    assert.equal(again.state.suggestedLabel, '87.5 kg');

    const detail = (await call(`/training/exercises/${id}`)).json;
    assert.equal(detail.sessions.length, 2);
    assert.equal(detail.checkpoints[1].label, 'Feb 27');
  });

  it('rejects invalid optional fields without creating a workout or appending a set', async () => {
    const exerciseId = journal.planExercises()[0]!.id;
    const body = { date: TODAY, exerciseId, weight: 22.5, reps: 8, requestId: 'tap-a' };
    const log = (fields: object) => call('/training/sets', 'POST', { ...body, ...fields });
    assert.equal((await log({ formReset: 'bad' })).status, 400);
    assert.deepEqual(journal.workouts(TODAY), []);
    const saved = await log({ formReset: true, note: 'Keep' });
    assert.equal(saved.status, 201);
    assert.equal((await log({ requestId: 'tap-b', note: 42, formReset: false })).status, 400);
    const view = (await call('/training/today')).json.exercises[0];
    assert.deepEqual([view.logged.length, view.formReset, view.note], [1, true, 'Keep']);
  });

  it('accepts a retry once and keeps deliberate identical sets separate', async () => {
    const exerciseId = journal.planExercises()[0]!.id;
    const body = { date: TODAY, exerciseId, weight: 22.5, reps: 8, requestId: 'tap-a', expectedSets: 0 };
    const log = (overrides = {}) => call('/training/sets', 'POST', { ...body, ...overrides });
    const first = await log();
    assert.equal(first.status, 201);
    assert.equal((await log()).json.logged.length, 1);
    assert.equal((await log({ reps: 9 })).status, 409);
    assert.equal((await log({ requestId: 'stale-tab' })).status, 409);
    assert.equal((await log({ requestId: 'tap-b', expectedSets: 1 })).json.logged.length, 2);
    assert.equal((await log()).json.logged.length, 2);
    journal.deleteWorkout(first.json.workoutId);
    assert.equal((await log()).status, 409);
    assert.deepEqual(journal.workouts(TODAY), []);
  });

  it('rolls back the workout and the retry receipt if saving the note fails', async (t) => {
    const body = { date: TODAY, exerciseId: journal.planExercises()[0]!.id, weight: 20, reps: 7, note: 'Check', requestId: 'retry' };
    const fail = t.mock.method(journal, 'setExerciseLog', () => { throw new Error('write failed'); });
    assert.equal((await call('/training/sets', 'POST', body)).status, 500);
    assert.deepEqual(journal.workouts(TODAY), []);
    fail.mock.restore();
    assert.equal((await call('/training/sets', 'POST', body)).json.logged.length, 1);
  });

  it('uses only earlier sessions for the target and limits rotation and Log to the selected date', async () => {
    const e = journal.planExercises()[0]!;
    const log = (date: string, weight: number) => call('/training/sets', 'POST', { date, exerciseId: e.id, weight, reps: 8 });
    const view = async (date: string) => (await call('/training/today?date=' + date)).json;
    await log(TODAY, 40);
    const past = await view('2026-11-03');
    assert.equal(past.next, e.dayId);
    assert.equal(past.exercises[0].restSeconds, 150);
    assert.equal(past.exercises[0].state.suggestion.last, null);
    assert.deepEqual((await call('/exercise?date=2026-11-03')).json.recent, []);
    const imported = journal.addWorkout({ day: '2026-11-02', name: 'History', source: 'import', externalId: 'history', start: null, kind: 'strength', minutes: null, calories: null, note: null });
    journal.addSets(imported.id, e.name, [{ weight: 15, reps: 9, rpe: null, seconds: null, distance: null }]);
    const current = (await log('2026-11-03', 20)).json;
    assert.equal(current.state.comparedWith, 'history');
    assert.equal(current.state.suggestion.last.day, '2026-11-02');
    const onDay = (await view('2026-11-03')).exercises[0];
    assert.deepEqual([onDay.state.last.day, onDay.logged.length, onDay.state.times], ['2026-11-02', 1, 1]);
    const history = (await call('/exercise?date=2026-11-03')).json.history[0];
    assert.deepEqual([history.lastDay, history.best.weight, history.times], ['2026-11-03', 20, 2]);
    assert.equal((await view(TODAY)).exercises[0].state.suggestion.last.day, '2026-11-03');
    assert.equal((await call('/training/exercises/' + e.id)).json.sessions.length, 3);
  });

  it('finishes early, keeps the original comparison, and lets Today resume a reopened session', async () => {
    const e = journal.planExercises()[0]!;
    const log = (date: string, reps: number) => call('/training/sets', 'POST', { date, exerciseId: e.id, weight: 20, reps });
    const last = (await log('2026-11-04', 8)).json.workoutId;
    const id = (await log(TODAY, 9)).json.workoutId;
    const view = async () => (await call('/training/today?date=' + TODAY)).json;
    const resume = () => journal.openWorkouts(TODAY);
    const patch = (body: object) => call('/exercise/workouts/' + id, 'PATCH', body);
    assert.equal(resume()[0]?.planDayId, e.dayId);
    assert.equal((await view()).workout.created, NOW);
    assert.equal((await patch({ finished: true })).status, 400);
    const start = NOW - 45 * 60000;
    assert.equal((await patch({ finished: true, start, minutes: 45 })).status, 200);
    assert.deepEqual(resume(), []);
    const done = await view();
    assert.equal(done.workout.finished, true);
    assert.equal(done.exercises[0].recap.previous.workoutId, last);
    assert.deepEqual(done.exercises[0].recap.previous.reps, [8]);
    assert.deepEqual(done.exercises[0].recap.current.reps, [9]);
    assert.equal(done.exercises[0].recap.next.sets, 3);
    assert.equal(done.exercises[1].recap, null);
    assert.equal((await log(TODAY, 8)).status, 409);
    assert.equal((await call('/exercise/workouts/' + id + '/sets', 'POST', { exercise: e.name, spec: '8@20' })).status, 409);
    assert.equal(collectForGym(join(dir, 'data.db')).workouts.find((w) => w.num === id)?.end, NOW);
    assert.equal((await patch({ finished: false })).status, 200);
    assert.equal(resume().length, 1);
    assert.equal((await log(TODAY, 8)).json.logged.length, 2);
    assert.equal(journal.entriesBetween(start, NOW).length, 0);
  });

  it('lets the plan be edited and exercises added', async () => {
    const plan = (await call('/training/plan')).json;
    const bench = plan.exercises[0].exercise;
    const changed = (await call(`/training/exercises/${bench.id}`, 'PATCH', { step: 1.25, goals: [{ day: '2027-02-14', weight: 75 }] })).json;
    assert.equal(changed.step, 1.25);
    assert.equal(changed.goals.find((g: { day: string }) => g.day === '2027-02-14').weight, 75);
    const added = await call('/training/exercises', 'POST', { name: 'Face Pull', dayId: bench.dayId, sets: 2, repMin: 12, repMax: 15, step: 2.5 });
    assert.equal(added.status, 201);
    assert.equal(added.json.position, 9);
    // A lift with no goals yet still offers every checkpoint to set one at.
    const page = async () => (await call(`/training/exercises/${added.json.id}`)).json;
    const blank = await page();
    assert.deepEqual(blank.checkpoints, []);
    assert.equal(blank.goalDays.length, 5);
    assert.ok(blank.goalDays.every((g: { weight: number | null }) => g.weight === null));
    await call(`/training/exercises/${added.json.id}`, 'PATCH', { goals: blank.goalDays.map((g: { day: string }) => ({ day: g.day, weight: 20 })) });
    assert.equal((await page()).checkpoints.length, 5);
    assert.equal((await call('/training/exercises', 'POST', { name: 'Bad', dayId: bench.dayId, sets: 2, repMin: 12, repMax: 10, step: 2.5 })).status, 400);
  });

  it('corrects the sets of an earlier session', async () => {
    const plan = (await call('/training/plan')).json;
    const id = plan.exercises.find((e: { exercise: { name: string } }) => e.exercise.name === 'Barbell Squat').exercise.id;
    for (const [weight, reps] of [[40, 10], [85, 9], [85, 8]]) await call('/training/sets', 'POST', { date: '2026-11-07', exerciseId: id, weight, reps });
    const session = async () => (await call(`/training/exercises/${id}`)).json.sessions.find((s: { day: string }) => s.day === '2026-11-07');
    const s = await session();
    assert.deepEqual(s.reps, [9, 8]);
    assert.equal(s.sets.length, 3);
    const path = `/training/sessions/${s.workoutId}`;
    const put = (body: object) => call(path, 'PUT', { exerciseId: id, sets: [], removed: [], ...body });
    assert.equal((await put({ sets: [{ id: s.sets[0].id, weight: 85, reps: 10 }, { id: null, weight: 85, reps: 7 }], removed: [s.sets[2].id] })).status, 204);
    const after = await session();
    assert.deepEqual([after.weight, after.reps], [85, [10, 9, 7]]);
    // Nothing waits for the phone: this one was logged here.
    assert.equal(journal.get('gym.setFixes'), undefined);
    assert.equal((await put({ removed: [s.sets[2].id] })).status, 409);
    assert.equal((await put({ sets: [{ id: null, weight: -5, reps: 7 }] })).status, 400);
    assert.equal((await put({ sets: [{ id: null, weight: 85, reps: 7.5 }] })).status, 400);
    assert.equal((await call('/training/sessions/999', 'PUT', { exerciseId: id, sets: [], removed: [] })).status, 404);
    assert.deepEqual((await session()).reps, [10, 9, 7]);
  });

  it('keeps the original date and plan day when a combined move and edit fails', async (t) => {
    const e = journal.planExercises()[0]!;
    const id = (await call('/training/sets', 'POST', { date: TODAY, exerciseId: e.id, weight: 20, reps: 8 })).json.workoutId;
    const original = journal.workout(id);
    const move = { day: '2026-11-09', planDayId: null };
    const patch = (minutes: number) => call('/exercise/workouts/' + id, 'PATCH', { ...move, minutes });
    assert.equal((await patch(-3)).status, 400);
    assert.deepEqual(journal.workout(id), original);
    const fail = t.mock.method(journal, 'updateWorkout', () => { throw new Error('write failed'); });
    assert.equal((await patch(45)).status, 500);
    assert.deepEqual(journal.workouts(move.day), []);
    assert.deepEqual(journal.workout(id), original);
    fail.mock.restore();
    const moved = (await patch(45)).json;
    assert.deepEqual([moved.day, moved.planDayId, moved.minutes], [move.day, null, 45]);
  });

  it('moves a workout to the right date and plan day', async () => {
    const plan = (await call('/training/plan')).json;
    const squat = plan.exercises.find((e: { exercise: { name: string } }) => e.exercise.name === 'Barbell Squat').exercise;
    const log = async (date: string) => (await call('/training/sets', 'POST', { date, exerciseId: squat.id, weight: 85, reps: 9 })).json.workoutId;
    const id = await log('2026-11-07');
    await log('2026-11-04');
    const patch = (body: object) => call(`/exercise/workouts/${id}`, 'PATCH', body);
    const upperA = plan.days.find((d: { name: string }) => d.name === 'Upper A').id;
    assert.equal((await patch({ day: '2026-11-04' })).status, 409);
    assert.equal((await patch({ day: '2026-11-11' })).status, 400);
    assert.equal((await patch({ planDayId: 999 })).status, 400);
    const moved = (await patch({ day: '2026-11-06', planDayId: upperA })).json;
    assert.deepEqual([moved.day, moved.planDayId, moved.name, moved.sets.length], ['2026-11-06', upperA, 'Upper A', 1]);
    assert.equal(journal.workouts('2026-11-07').length, 0);
    assert.equal((await patch({ planDayId: null })).json.planDayId, null);
  });

  it('builds the progress dashboard', async () => {
    journal.setWeighIn({ day: '2026-11-09', weight: 71.4, bodyFat: null, waist: 80 });
    const d = (await call('/training/progress')).json;
    assert.ok(d.weeks.length >= 1);
    assert.equal(d.body.targets.length, 5);
    assert.equal(d.body.targets[0].ffmi, 19.81);
    assert.ok(d.aim.some((p: { aim: number | null }) => p.aim !== null));
  });
});

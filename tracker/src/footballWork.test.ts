import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { COPENHAGEN_PLANK, COSSACK_SQUAT, FOOTBALL_DAY, footballWorkSql, JUMPS, NORDIC_CURL } from './footballWork.ts';
import { works } from './muscles.ts';
import { fixedLoad, flags, verdict } from './progression.ts';
import { Store } from './store.ts';
import { nextPlanDay } from './trainingPlan.ts';
import type { PlanDay, TrainingSource } from './trainingTypes.ts';

const LOWER_A = [
  '1 Barbell Squat', '2 Romanian Deadlift', '3 Machine Seated Leg Curl', '4 Machine Single-Leg Extension',
  '5 Machine Standing Single-Leg Calf Raise', '6 Machine Seated Single-Leg Calf Raise', '7 Seated Kettlebell Tibialis Raise', '8 Machine Seated Crunch',
];
const LOWER_B = [
  '1 Barbell Deadlift', '2 DB Bulgarian Split Squat', '3 Iso-Lateral Hip Thrust (Machine)', '4 Machine Seated Hip Adduction',
  '5 Plate-Loaded Shrug', '6 Machine Seated Crunch (Arm Pad Version)',
];
const FOOTBALL = [
  ...JUMPS.map((e, i) => `${i + 1} ${e.name}`),
  '6 Barbell Deadlift', '7 DB Bulgarian Split Squat', `8 ${COSSACK_SQUAT.name}`, '9 Iso-Lateral Hip Thrust (Machine)',
  `10 ${NORDIC_CURL.name}`, `11 ${COPENHAGEN_PLANK.name}`, '12 Machine Seated Crunch (Arm Pad Version)',
];

function withDb(run: (db: Database.Database) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'football-work-'));
  const file = join(dir, 'data.db');
  let db: Database.Database | null = null;
  try {
    new Store(file).close();
    db = new Database(file);
    run(db);
  } finally {
    db?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const day = (db: Database.Database, name: string) =>
  (db.prepare('SELECT e.position, e.name FROM plan_exercises e JOIN plan_days d ON d.id = e.day_id WHERE d.name = ? AND e.active = 1 ORDER BY e.position, e.id').all(name) as { position: number; name: string }[])
    .map((r) => `${r.position} ${r.name}`);
const row = (db: Database.Database, dayName: string, name: string) =>
  db.prepare('SELECT e.id, e.sets, e.rep_min, e.rep_max, e.note, e.bodyweight FROM plan_exercises e JOIN plan_days d ON d.id = e.day_id WHERE d.name = ? AND e.name = ? AND e.active = 1').get(dayName, name) as Record<string, unknown>;

test('the football day is its own option, standing in for Lower B; Lower A and Lower B stay as they are', () => {
  withDb((db) => {
    assert.deepEqual(day(db, 'Lower A'), LOWER_A);
    assert.deepEqual(day(db, 'Lower B'), LOWER_B);
    assert.deepEqual(day(db, FOOTBALL_DAY), FOOTBALL);
    const days = db.prepare('SELECT id, name, position, alternative_to FROM plan_days ORDER BY position').all() as Record<string, unknown>[];
    assert.deepEqual(days.map((d) => d['name']), ['Upper A', 'Lower A', 'Upper B', 'Lower B', FOOTBALL_DAY]);
    assert.equal(days[4]!['alternative_to'], days[3]!['id']);
    // Lower B's deadlift unchanged; the football copy has its own reps and Lower B's goals.
    const b = row(db, 'Lower B', 'Barbell Deadlift');
    const f = row(db, FOOTBALL_DAY, 'Barbell Deadlift');
    assert.deepEqual([b['rep_min'], b['rep_max'], b['note']], [5, 8, 'Rebuilding']);
    assert.deepEqual([f['rep_min'], f['rep_max']], [5, 6]);
    const goals = (id: unknown) => db.prepare('SELECT day, weight_kg FROM exercise_goals WHERE plan_exercise_id = ? ORDER BY day').all(id);
    assert.ok(goals(b['id']).length > 0);
    assert.deepEqual(goals(f['id']), goals(b['id']));
    assert.deepEqual([row(db, FOOTBALL_DAY, NORDIC_CURL.name)['rep_min'], row(db, FOOTBALL_DAY, NORDIC_CURL.name)['bodyweight']], [3, 1]);
    // Running it again changes nothing.
    const before = [day(db, 'Lower A'), day(db, 'Lower B'), day(db, FOOTBALL_DAY), db.prepare('SELECT COUNT(*) AS n FROM exercise_goals').get()];
    db.exec(footballWorkSql(Date.now()));
    assert.deepEqual([day(db, 'Lower A'), day(db, 'Lower B'), day(db, FOOTBALL_DAY), db.prepare('SELECT COUNT(*) AS n FROM exercise_goals').get()], before);
  });
});

test('a database with the Nov 30 version gets Lower A and Lower B back, and the new lifts on the football day', () => {
  withDb((db) => {
    // The Nov 30 shape: the football lifts on Lower B, its shrug and adductor machine archived, a side plank on Lower A.
    const id = (name: string) => (db.prepare('SELECT id FROM plan_days WHERE name = ?').get(name) as { id: number }).id;
    const [A, B] = [id('Lower A'), id('Lower B')];
    const F = id(FOOTBALL_DAY);
    db.exec(`DELETE FROM exercise_goals WHERE plan_exercise_id IN (SELECT id FROM plan_exercises WHERE day_id = ${F});
      DELETE FROM plan_exercises WHERE day_id = ${F}; DELETE FROM plan_days WHERE id = ${F}`);
    db.exec(`UPDATE plan_exercises SET active = 0 WHERE day_id = ${B} AND name IN ('Plate-Loaded Shrug', 'Machine Seated Hip Adduction')`);
    db.exec(`UPDATE plan_exercises SET rep_min = 5, rep_max = 6, note = 'Leave 2–3 reps in the tank: Wednesday is football.' WHERE day_id = ${B} AND name = 'Barbell Deadlift'`);
    db.exec(`UPDATE plan_exercises SET rep_min = 8, rep_max = 10, note = 'Reps per leg. 3-second lowering, stop 2 reps short of failure.' WHERE day_id = ${B} AND name = 'DB Bulgarian Split Squat'`);
    const add = db.prepare("INSERT INTO plan_exercises (day_id, position, name, sets, rep_min, rep_max, step_kg, bodyweight, note, created_ms) VALUES (?, ?, ?, 2, 3, 3, 2.5, 1, ?, 0)");
    for (const [i, e] of [...JUMPS, COSSACK_SQUAT, NORDIC_CURL, COPENHAGEN_PLANK].entries()) add.run(B, 20 + i, e.name, e.note);
    add.run(A, 9, 'Side Plank', 'Log seconds per side as reps. Straight line from head to feet.');
    const moved = (db.prepare(`SELECT id FROM plan_exercises WHERE day_id = ${B} AND name = ?`).get(NORDIC_CURL.name) as { id: number }).id;

    db.exec(footballWorkSql(Date.now()));
    assert.deepEqual(day(db, 'Lower A'), LOWER_A);
    assert.deepEqual(day(db, 'Lower B'), LOWER_B);
    assert.deepEqual(day(db, FOOTBALL_DAY), FOOTBALL);
    assert.deepEqual([row(db, 'Lower B', 'Barbell Deadlift')['rep_max'], row(db, 'Lower B', 'DB Bulgarian Split Squat')['rep_max']], [8, 12]);
    // The new lifts moved rather than being made again.
    assert.equal(row(db, FOOTBALL_DAY, NORDIC_CURL.name)['id'], moved);
  });
});

test('the rotation counts the football day as Lower B and never suggests it', () => {
  const days: PlanDay[] = [
    { id: 1, name: 'Upper A', position: 1, note: null }, { id: 2, name: 'Lower A', position: 2, note: null },
    { id: 3, name: 'Upper B', position: 3, note: null }, { id: 4, name: 'Lower B', position: 4, note: null },
    { id: 5, name: FOOTBALL_DAY, position: 5, note: null, alternativeTo: 4 },
  ];
  const after = (planDayId: number | null) => nextPlanDay({
    planDays: () => days, checkpoints: () => [], bodyGoals: () => [], weighIns: () => [], strengthDays: () => [], firstWorkoutDay: () => null, planWorkout: () => null,
    planExercises: () => [{ id: 1, dayId: 1, position: 1, name: 'Row', aliases: [], sets: 3, repMin: 8, repMax: 12, step: 2.5, laterSlot: false, perHand: false, perSide: false, bodyweight: false, note: null, active: true, restSeconds: 90, goals: [] }],
    trainingSets: () => planDayId === null ? [] : [{ setId: 1, workoutId: 1, day: '2026-12-07', planDayId, source: 'phone', exercise: 'Row', setNo: 1, reps: 10, weight: 50, flag: null, formReset: false, note: null }],
  } as unknown as TrainingSource);
  assert.equal(after(null), 1);
  assert.equal(after(3), 4); // after Upper B: Lower B, not the football day
  assert.equal(after(4), 1);
  assert.equal(after(5), 1); // the football day done: on to Upper A, as after Lower B
  // With Lower B gone, the football day is an ordinary day.
  days.splice(3, 1);
  assert.equal(after(3), 5);
});

test('what the new lifts train: jumps count no sets, Copenhagen planks the adductors', () => {
  for (const e of JUMPS) assert.deepEqual(works(e.name), { main: [], helps: [] }, e.name);
  assert.deepEqual(works(NORDIC_CURL.name)?.main, ['Hamstrings']);
  assert.deepEqual(works(COPENHAGEN_PLANK.name)?.main, ['Adductors']);
  assert.deepEqual(works(COSSACK_SQUAT.name)?.main, ['Quads', 'Adductors']);
  assert.deepEqual(works('Iso-Lateral Hip Thrust (Machine)')?.main, ['Glutes']);
});

test('a fixed drill (bodyweight, one rep count) never asks for more weight and is never stalled', () => {
  const rule = { sets: 2, repMin: 3, repMax: 3, step: 2.5, laterSlot: false, bodyweight: true };
  assert.ok(JUMPS.every((e) => fixedLoad(e)));
  assert.ok(!fixedLoad(NORDIC_CURL) && !fixedLoad({ repMin: 5, repMax: 5, bodyweight: false }));
  const v = verdict(rule, 0, [3, 3]);
  assert.equal(v.kind, 'HOLD');
  assert.equal(v.nextWeight, 0);
  const sessions = Array.from({ length: 5 }, (_, i) => ({ day: `2026-12-0${i + 1}`, weight: 0, reps: [3, 3], copied: false, formReset: false }));
  assert.deepEqual(flags(rule, sessions), []);
});

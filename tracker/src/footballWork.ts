// Lower B · Football (Dec 2026): an alternative to Lower B, chosen when wanted, never in
// place of it. Done on a Monday, two days before Wednesday football, it trains change of
// direction and guards against football's common injuries without leaving the legs sore for
// the game: jumps and direction changes first, while fresh (braking, sideways push-off,
// landing control), then Lower B's main lifts with fewer reps, a Cossack squat, Nordic curls
// (hamstring strains) and Copenhagen planks (groin strains) in place of the shrug and the
// adductor machine. The rotation counts it as Lower B and never suggests it on its own
// (trainingPlan.ts nextPlanDay). The phone's side is gym/convex/migrations.ts (footballV1),
// with the same names and settings from here.
import type { AddedExercise } from './calfWork.ts';

/** A football-day lift: bodyweight ones log added kg (0 = bodyweight). Bodyweight with one rep count is a fixed drill (progression.ts fixedLoad). */
export type FootballExercise = AddedExercise & { bodyweight: boolean };

export const FOOTBALL_DAY = 'Lower B · Football';
export const FOOTBALL_DAY_NOTE = 'Pick this instead of Lower B when you want football work: jumps first, every lift 2 reps short of failure so Wednesday is fresh. It counts as Lower B in the rotation.';
/** The day it stands in for. */
export const BASE_DAY = 'Lower B';

const drill = (name: string, sets: number, reps: number, restSeconds: number, note: string): FootballExercise => ({
  name, sets, repMin: reps, repMax: reps, step: 2.5, laterSlot: false, restSeconds, note, bodyweight: true,
});

export const SNAP_DOWN = drill('Snap-Down to Stick', 2, 3, 60,
  'Full effort. Stand tall on your toes, arms up, then drop fast into a half squat and freeze. Land quietly, knees over toes, not caving in.');
export const LATERAL_BOUND = drill('Lateral Bound to Stick', 3, 3, 75,
  'Reps per side. Jump sideways off one leg as far as you can and land on the other; hold the landing 2 s, hips low, knee over toes. Trains the push-off and the brake of a cut.');
export const SINGLE_LEG_HOP = drill('Single-Leg Hop to Stick', 2, 3, 60,
  'Reps per leg. Hop forward on one leg and hold the landing 2 s: quiet, knee over toes, not caving in. Protects the knee (ACL) and ankle.');
export const LINE_HOPS = drill('Lateral Line Hops', 2, 10, 60,
  'Log seconds as reps. Feet together, hop side to side over a line as fast as you can, on the balls of the feet, short contacts.');
export const SPRINT_TO_STOP = drill('Sprint to Stop (10 m)', 3, 1, 90,
  'One rep a set. Sprint 10 m and stop within 3 short, choppy steps, hips low. Needs a clear lane; walk back.');

export const COSSACK_SQUAT: FootballExercise = {
  name: 'Cossack Squat', sets: 2, repMin: 6, repMax: 8, step: 2.5, laterSlot: true, restSeconds: 90, bodyweight: true,
  note: 'Reps per side; weight = added kg (hold a plate or kettlebell in front). Wide stance, sit down onto one leg, the other straight with the toes up. Strength and mobility in the wide positions a cut happens in.',
};

export const NORDIC_CURL: FootballExercise = {
  name: 'Nordic Hamstring Curl', sets: 2, repMin: 3, repMax: 6, step: 2.5, laterSlot: true, restSeconds: 120, bodyweight: true,
  note: 'Knees on a pad, heels held down. Lower yourself forward as slowly as you can with the hips straight, catch yourself with your hands, push back up. Cuts hamstring strains. Very sore the first two weeks: stop well short of failure, add a set (up to 3×6) only once Monday no longer leaves you sore on Wednesday.',
};

export const COPENHAGEN_PLANK: FootballExercise = {
  name: 'Copenhagen Plank', sets: 2, repMin: 20, repMax: 30, step: 2.5, laterSlot: false, restSeconds: 60, bodyweight: true,
  note: 'Log seconds per side as reps. Side plank with the top leg on a bench and the bottom leg off the floor. Too hard: put the knee on the bench, not the foot. Cuts groin strains.',
};

/** The jumps and direction changes, in order, before the deadlift. */
export const JUMPS: readonly FootballExercise[] = [SNAP_DOWN, LATERAL_BOUND, SINGLE_LEG_HOP, LINE_HOPS, SPRINT_TO_STOP];

/** A Lower B lift done on the football day too: copied from Lower B (goals and all), with these reps and note where given. */
export interface FromLowerB {
  name: string;
  repMin?: number;
  repMax?: number;
  note?: string;
}

export const DEADLIFT: FromLowerB = { name: 'Barbell Deadlift', repMin: 5, repMax: 6, note: 'Leave 2–3 reps in the tank: Wednesday is football.' };
export const SPLIT_SQUAT: FromLowerB = { name: 'DB Bulgarian Split Squat', repMin: 8, repMax: 10, note: 'Reps per leg. 3-second lowering, stop 2 reps short of failure.' };
export const HIP_THRUST: FromLowerB = { name: 'Iso-Lateral Hip Thrust (Machine)' };
export const CRUNCH: FromLowerB = { name: 'Machine Seated Crunch (Arm Pad Version)' };

/** The football day, in order. A Lower B lift that isn't on Lower B is left out. */
export const FOOTBALL_ORDER: readonly (FootballExercise | FromLowerB)[] = [
  ...JUMPS, DEADLIFT, SPLIT_SQUAT, COSSACK_SQUAT, HIP_THRUST, NORDIC_CURL, COPENHAGEN_PLANK, CRUNCH,
];

export const isNew = (e: FootballExercise | FromLowerB): e is FootballExercise => 'sets' in e;

const q = (v: string) => `'${v.replace(/'/g, "''")}'`;

/**
 * For رقيب's database: the football day after the other days, an alternative to Lower B,
 * with its lifts. Lower A and Lower B stay as they are. Running it again changes nothing.
 *
 * An earlier version (Nov 30) reshaped Lower B itself and added a side plank to Lower A;
 * this puts those days back first. Nothing was logged under the new lifts, and the lifts it
 * had archived come back as they were.
 */
export function footballWorkSql(now: number): string {
  const day = (name: string) => `(SELECT id FROM plan_days WHERE name = ${q(name)} ORDER BY id LIMIT 1)`;
  const B = day(BASE_DAY);
  const F = day(FOOTBALL_DAY);
  const has = (d: string, name: string) => `EXISTS (SELECT 1 FROM plan_exercises x WHERE x.day_id = ${d} AND x.name = ${q(name)} AND x.active = 1)`;
  const newNames = FOOTBALL_ORDER.filter(isNew).map((e) => q(e.name)).join(', ');
  const named = FOOTBALL_ORDER.map((e) => e.name);
  const rank = `CASE name ${named.map((n, i) => `WHEN ${q(n)} THEN ${i + 1}`).join(' ')} ELSE ${named.length + 1} END`;
  const lowerB = ['Barbell Deadlift', 'DB Bulgarian Split Squat', 'Iso-Lateral Hip Thrust (Machine)', 'Machine Seated Hip Adduction', 'Plate-Loaded Shrug', 'Machine Seated Crunch (Arm Pad Version)'];
  const lowerBRank = `CASE name ${lowerB.map((n, i) => `WHEN ${q(n)} THEN ${i + 1}`).join(' ')} ELSE ${lowerB.length + 1} END`;
  return `
    -- 1. Undo the Nov 30 version: Lower A loses its side plank, Lower B gets its lifts back.
    DELETE FROM plan_exercises WHERE name = 'Side Plank' AND note LIKE 'Log seconds per side as reps.%'
      AND day_id = ${day('Lower A')};
    UPDATE plan_exercises SET active = 1 WHERE day_id = ${B} AND active = 0
      AND name IN ('Plate-Loaded Shrug', 'Machine Seated Hip Adduction')
      AND NOT ${has(B, 'Plate-Loaded Shrug')} AND NOT ${has(B, 'Machine Seated Hip Adduction')};
    UPDATE plan_exercises SET rep_min = 5, rep_max = 8, note = 'Rebuilding'
      WHERE day_id = ${B} AND name = 'Barbell Deadlift' AND rep_min = 5 AND rep_max = 6 AND note = ${q(DEADLIFT.note!)};
    UPDATE plan_exercises SET rep_min = 8, rep_max = 12, note = 'Reps per leg'
      WHERE day_id = ${B} AND name = 'DB Bulgarian Split Squat' AND rep_min = 8 AND rep_max = 10 AND note = ${q(SPLIT_SQUAT.note!)};

    -- 2. The football day, after the others, standing in for Lower B.
    INSERT INTO plan_days (name, position, note, alternative_to)
      SELECT ${q(FOOTBALL_DAY)}, (SELECT COALESCE(MAX(position), 0) + 1 FROM plan_days), ${q(FOOTBALL_DAY_NOTE)}, ${B}
      WHERE ${B} IS NOT NULL AND ${F} IS NULL;

    -- 3. Its new lifts: the ones Nov 30 put on Lower B move over; any still missing are made.
    UPDATE plan_exercises SET day_id = ${F} WHERE day_id = ${B} AND active = 1 AND name IN (${newNames}) AND ${F} IS NOT NULL;
    ${FOOTBALL_ORDER.filter(isNew).map((e) => `
    INSERT INTO plan_exercises (day_id, position, name, aliases, sets, rep_min, rep_max, step_kg, later_slot, per_hand, per_side, bodyweight, note, active, created_ms)
      SELECT ${F}, 0, ${q(e.name)}, '[]', ${e.sets}, ${e.repMin}, ${e.repMax}, ${e.step}, ${e.laterSlot ? 1 : 0}, 0, 0, ${e.bodyweight ? 1 : 0}, ${q(e.note)}, 1, ${now}
      WHERE ${F} IS NOT NULL AND NOT ${has(F, e.name)};`).join('')}

    -- 4. Lower B's lifts it shares, copied with their goals (history goes by name, so it's shared).
    ${FOOTBALL_ORDER.filter((e): e is FromLowerB => !isNew(e)).map((e) => `
    INSERT INTO plan_exercises (day_id, position, name, aliases, sets, rep_min, rep_max, step_kg, later_slot, per_hand, per_side, bodyweight, note, active, created_ms)
      SELECT ${F}, 0, name, aliases, sets, ${e.repMin ?? 'rep_min'}, ${e.repMax ?? 'rep_max'}, step_kg, later_slot, per_hand, per_side, bodyweight, ${e.note === undefined ? 'note' : q(e.note)}, 1, ${now}
      FROM plan_exercises WHERE day_id = ${B} AND name = ${q(e.name)} AND active = 1 AND ${F} IS NOT NULL AND NOT ${has(F, e.name)}
      ORDER BY id LIMIT 1;
    INSERT OR IGNORE INTO exercise_goals (plan_exercise_id, day, weight_kg)
      SELECT f.id, g.day, g.weight_kg FROM exercise_goals g
        JOIN plan_exercises b ON b.id = g.plan_exercise_id AND b.day_id = ${B} AND b.name = ${q(e.name)} AND b.active = 1
        JOIN plan_exercises f ON f.day_id = ${F} AND f.name = ${q(e.name)} AND f.active = 1
      WHERE f.created_ms = ${now};`).join('')}

    -- 5. Both days in order: the football day as listed, Lower B as it was.
    CREATE TEMP TABLE football_order AS
      SELECT id, ROW_NUMBER() OVER (PARTITION BY day_id ORDER BY CASE WHEN day_id = ${F} THEN ${rank} ELSE ${lowerBRank} END, position, id) AS pos
      FROM plan_exercises WHERE day_id IN (${B}, ${F}) AND active = 1;
    UPDATE plan_exercises SET position = (SELECT pos FROM football_order o WHERE o.id = plan_exercises.id)
      WHERE id IN (SELECT id FROM football_order);
    DROP TABLE football_order;`;
}

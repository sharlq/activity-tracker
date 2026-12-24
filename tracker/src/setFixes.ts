// Corrections to a workout already logged: a wrong weight or reps, a set missed or logged
// twice, the wrong date, or the wrong day of the plan.
// The same plain function runs here, when a workout comes down from the phone again
// (gymSync.ts), and in the gym app (gym/convex/sync.ts), so all three end up the same.

/** Ids the gym app gives what's logged there start here; below it is the PC's own. */
export const PHONE_IDS_FROM = 100_000_000;
/**
 * SQL for the id of a row added on the PC: one past its highest. Left to itself SQLite goes past
 * the phone's ids, and the next workout from there would land on the row.
 */
export const nextPcId = (table: 'workouts' | 'workout_sets'): string => {
  // Reusing a deleted workout's id could direct a delayed deletion at a new session.
  const highest = (name: string) => `(SELECT COALESCE(MAX(id), 0) FROM ${name} WHERE id < ${PHONE_IDS_FROM})`;
  const last = table === 'workouts' ? `MAX(${highest(table)}, ${highest('deleted_workouts')})` : highest(table);
  return `(${last} + 1)`;
};
/** The settings row holding corrections the gym app hasn't taken yet. */
export const SET_FIXES_KEY = 'gym.setFixes';

export interface FixableSet {
  num: number;
  exercise: string;
  position: number;
  setNo: number;
  reps: number | null;
  weight: number | null;
  rpe: number | null;
  seconds: number | null;
  distance: number | null;
  flag: string | null;
  at: number | null;
}

/** A set as corrected. The optional ones are only for a set added here that has them. */
export interface FixedSet {
  num: number;
  exercise: string;
  weight: number | null;
  reps: number | null;
  rpe?: number;
  seconds?: number;
  distance?: number;
}

/** What to change in one workout. A set it doesn't have yet is added, if the PC made its id. */
export interface SetFix {
  workoutId: number;
  sets: FixedSet[];
  removed: number[];
  /** The date it was really on. */
  day?: string;
  /** The plan day it really was, by name too: the phone can know the same day under its own id. Null num for none. */
  planDay?: { num: number | null; name: string | null };
}

interface FixableWorkout {
  day: string;
  start: number | null;
  end: number | null;
  name: string;
  planDayNum: number | null;
  sets: FixableSet[];
}

/** How far a workout's times move when its date does: whole days, so the time of day stays. */
export const dayShift = (from: string, to: string): number => Date.parse(to) - Date.parse(from);

/**
 * A whole workout with its correction. `planDayNum` is the corrected plan day's id where this
 * runs. Doing it twice changes nothing more.
 */
export function applyWorkoutFix<W extends FixableWorkout>(w: W, fix: SetFix, planDayNum: number | null = fix.planDay?.num ?? null): W {
  const shift = fix.day === undefined ? 0 : dayShift(w.day, fix.day);
  const moved = (t: number | null) => (t === null ? null : t + shift);
  const sets = applySetFix(w.sets as (FixableSet & { restEnd?: number })[], fix).map((s) => ({
    ...s,
    at: moved(s.at),
    ...('restEnd' in s && s.restEnd !== undefined ? { restEnd: s.restEnd + shift } : {}),
  }));
  return {
    ...w, sets, day: fix.day ?? w.day, start: moved(w.start), end: moved(w.end),
    ...(fix.planDay ? { planDayNum, name: fix.planDay.name ?? w.name } : {}),
  };
}

export function applySetFix<S extends FixableSet>(sets: readonly S[], fix: SetFix): (S | FixableSet)[] {
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const out: (S | FixableSet)[] = sets.filter((s) => !fix.removed.includes(s.num));
  for (const f of fix.sets) {
    const i = out.findIndex((s) => s.num === f.num);
    const old = out[i];
    if (old) {
      // A corrected set is no longer a likely typo.
      out[i] = { ...old, weight: f.weight, reps: f.reps, flag: old.flag === 'outlier' ? null : old.flag };
    } else if (f.num < PHONE_IDS_FROM) {
      const mine = sets.filter((s) => same(s.exercise, f.exercise));
      const position = mine[0]?.position ?? Math.max(0, ...out.map((s) => s.position)) + 1;
      const setNo = Math.max(0, ...out.filter((s) => same(s.exercise, f.exercise)).map((s) => s.setNo)) + 1;
      out.push({ num: f.num, exercise: mine[0]?.exercise ?? f.exercise, position, setNo, reps: f.reps, weight: f.weight, rpe: f.rpe ?? null, seconds: f.seconds ?? null, distance: f.distance ?? null, flag: null, at: null });
    }
    // Else it was removed on the phone since: it stays gone.
  }
  // Number each exercise's sets again, in their order.
  const numbered = new Map<number, number>();
  const count = new Map<string, number>();
  for (const s of [...out].sort((a, b) => a.setNo - b.setNo)) {
    const n = (count.get(s.exercise.toLowerCase()) ?? 0) + 1;
    count.set(s.exercise.toLowerCase(), n);
    numbered.set(s.num, n);
  }
  return out.map((s) => ({ ...s, setNo: numbered.get(s.num) as number }));
}

/** The waiting corrections with one more: later changes to the same set win. */
export function queueFix(waiting: readonly SetFix[], fix: SetFix): SetFix[] {
  const old = waiting.find((f) => f.workoutId === fix.workoutId);
  if (!old) return [...waiting, fix];
  const merged: SetFix = {
    ...old,
    ...fix,
    sets: [...old.sets.filter((s) => !fix.removed.includes(s.num) && !fix.sets.some((n) => n.num === s.num)), ...fix.sets.map((n) => ({ ...old.sets.find((s) => s.num === n.num), ...n }))],
    removed: [...new Set([...old.removed.filter((n) => !fix.sets.some((s) => s.num === n)), ...fix.removed])],
  };
  return waiting.map((f) => (f === old ? merged : f));
}

export const fixesFrom = (value: unknown): SetFix[] => (Array.isArray(value) ? (value as SetFix[]) : []);

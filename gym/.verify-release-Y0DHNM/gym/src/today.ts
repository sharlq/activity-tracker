import { viewOf } from '../convex/lib/today';
import { sourceOf, type Loaded } from '../convex/lib/source';
import { nextPlanDay } from '../../tracker/src/trainingPlan.ts';
import type { FunctionReturnType } from 'convex/server';
import type { api } from '../convex/_generated/api';

export type Recommendations = FunctionReturnType<typeof api.training.recommendations>;
export type LiveWorkout = FunctionReturnType<typeof api.training.activeWorkout>;

/** Historical targets stay fixed as the current session's sets and verdict change. */
export function combineToday(history: Recommendations, live: LiveWorkout, requested?: number): FunctionReturnType<typeof api.training.today> {
  const { base, alternatives, plan } = history;
  if (base.kind !== 'day' || !plan) return base;
  const data: Loaded = { ...plan, workouts: live, checkpoints: [], settings: [], bodyGoals: [], weighIns: [] };
  const next = live.length ? nextPlanDay(sourceOf(data), base.date, base.next) : base.next;
  const current = viewOf(data, base.date, requested, next);
  if (current.kind !== 'day') return base;
  const selected = alternatives.find(d => d.kind === 'day' && d.day.id === current.day.id);
  const view = selected?.kind === 'day' ? selected : base;
  const byExercise = new Map(current.exercises.map(e => [e.num, e]));
  return {
    ...view, started: current.started, next, workout: current.workout,
    exercises: view.exercises.map(e => {
      const logged = byExercise.get(e.num);
      return logged ? { ...e, logged: logged.logged, now: logged.now } : e;
    }),
  };
}

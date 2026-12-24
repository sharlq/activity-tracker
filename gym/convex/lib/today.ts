// Pure view shared by the legacy query, historical suggestions and the phone's live sets.
import { ConvexError } from 'convex/values';
import { activePlan, sourceOf, type Loaded } from './source';
import { groupedOrder, supersetInfo } from './supersets';
import { nextPlanDay, todayView } from '../../../tracker/src/trainingPlan.ts';

export function viewOf(data: Loaded, date: string, dayNum?: number, rotation?: number | null) {
  const plan = activePlan(data);
  const plans = [...data.plans].sort((a, b) => a.createdAt - b.createdAt).map((p) => ({ num: p.num, name: p.name, active: p.num === plan?.num }));
  if (!plan) return { kind: 'no plan' as const, plans };
  const source = sourceOf(data, plan.num);
  const dayIds = new Set(source.planDays().map((d) => d.id));
  const started = data.workouts.filter((w) => w.day === date && w.planDayNum !== null && dayIds.has(w.planDayNum)).sort((a, b) => a.num - b.num).at(-1)?.planDayNum ?? null;
  const next = rotation === undefined ? nextPlanDay(source, date) : rotation;
  const id = (dayNum !== undefined && dayIds.has(dayNum) ? dayNum : null) ?? started ?? next;
  if (id === null) return { kind: 'empty plan' as const, plan: { num: plan.num, name: plan.name }, plans };
  const view = todayView(source, date, id);
  if (!view) throw new ConvexError('no such plan day');
  const workout = view.workoutId === null ? null : data.workouts.find((w) => w.num === view.workoutId) ?? null;
  const rest = new Map(data.exercises.map((e) => [e.num, e.restSeconds]));
  // Supersets on this day: their members come together, A1 then A2, and rest after each round.
  const dayDocs = data.exercises.filter((e) => e.dayNum === view.day.id && e.active).sort((a, b) => a.position - b.position || a.num - b.num);
  const supersets = supersetInfo(dayDocs, data.supersets.filter((g) => g.dayNum === view.day.id));
  // How hard each set felt (RPE), which the engine's view of a set doesn't carry.
  const rpeOf = new Map((workout?.sets ?? []).map((s) => [s.num, s.rpe]));
  // When Skip/Done ended the rest after a set.
  const restEndOf = new Map((workout?.sets ?? []).map((s) => [s.num, s.restEnd ?? null]));
  return {
    kind: 'day' as const,
    plan: { num: plan.num, name: plan.name },
    plans,
    date,
    day: view.day,
    days: view.days,
    next,
    started,
    workout: workout ? { num: workout.num, origin: workout.origin, start: workout.start, end: workout.end, sets: workout.sets.length } : null,
    exercises: groupedOrder(view.exercises, (x) => x.state.exercise.id, supersets).map(({ state, logged, now }) => ({
      num: state.exercise.id,
      name: state.exercise.name,
      note: state.exercise.note,
      sets: state.suggestion.sets,
      planSets: state.rule.sets,
      setsReason: state.suggestion.setsReason,
      repMin: state.rule.repMin,
      repMax: state.rule.repMax,
      step: state.rule.step,
      bodyweight: !!state.rule.bodyweight,
      perHand: !!state.rule.perHand,
      perSide: !!state.rule.perSide,
      laterSlot: state.rule.laterSlot,
      restSeconds: rest.get(state.exercise.id) ?? 90,
      superset: supersets.get(state.exercise.id) ?? null,
      suggested: state.suggestion.weight,
      suggestedLabel: state.suggestedLabel,
      beat: state.suggestion.beat,
      last: state.suggestion.last ? { day: state.suggestion.last.day, weight: state.suggestion.last.weight, reps: state.suggestion.last.reps } : null,
      lastVerdict: state.suggestion.verdict?.message ?? null,
      threshold: state.suggestion.threshold,
      lowestOk: state.suggestion.lowestOk,
      progress: state.progress,
      flags: state.flags,
      logged: logged.map((s) => ({ ...s, rpe: rpeOf.get(s.id) ?? null, restEnd: restEndOf.get(s.id) ?? null })),
      now: now ? { kind: now.kind, message: now.message } : null,
    })),
  };
}

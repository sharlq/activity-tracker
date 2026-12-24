// The gym app's functions: today's workout from the plan, logging it a set at a time,
// the rest length per exercise, finishing, and the summary. Every one takes the gym key.
// The engine is the PC's own (tracker/src/trainingPlan.ts), run on the cloud's data.
import { ConvexError, v } from 'convex/values';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { mutation, query } from './_generated/server';
import { checkGymKey } from './access';
import { set } from './schema';
import { preferences, scoreReport } from './strength';
import type { Summary } from './lib/summary';
import { invalidateReports, report, saveReport } from './lib/reports';
import { nextNum } from './lib/nums';
import { activePlan, loadTraining, planExerciseOf, planOfDay, sourceOf } from './lib/source';
import { minutesOf, pickPrevious, summarize } from './lib/summary';
import { viewOf } from './lib/today';

const day = v.string();
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);


function requirePhoneOwner(w: Doc<'workouts'>): void {
  if (w.origin !== 'gym') throw new ConvexError('This workout started on the PC. Continue it there or choose another plan day.');
  if (w.deletedByPc) throw new ConvexError('This workout was deleted on the PC.');
}

async function workoutByNum(ctx: MutationCtx, num: number): Promise<Doc<'workouts'>> {
  const w = await ctx.db.query('workouts').withIndex('by_num', (q) => q.eq('num', num)).unique();
  if (!w || w.deleted) throw new ConvexError('no such workout');
  requirePhoneOwner(w);
  return w;
}

/** For the sign-in screen: is this the key? */
export const ping = query({
  args: { key: v.string() },
  handler: async (_ctx, { key }) => {
    checkGymKey(key);
    return true;
  },
});

const todayArgs = { key: v.string(), date: day, dayNum: v.optional(v.number()) };
function checkDay(key: string, date: string) {
  checkGymKey(key);
  if (!isDay(date)) throw new ConvexError('date must look like 2026-11-15');
}

async function historyBefore(ctx: QueryCtx, date: string) {
  return ctx.db.query('workouts').withIndex('by_day', q => q.lt('day', date))
    .filter(q => q.neq(q.field('deleted'), true)).collect();
}

async function onDay(ctx: QueryCtx, date: string) {
  return ctx.db.query('workouts').withIndex('by_day', q => q.eq('day', date))
    .filter(q => q.neq(q.field('deleted'), true)).collect();
}

// Kept for installed clients and the PC parity check. Updated clients subscribe separately.
export const today = query({
  args: todayArgs,
  handler: async (ctx, { key, date, dayNum }) => {
    checkDay(key, date);
    const [prior, live] = await Promise.all([historyBefore(ctx, date), onDay(ctx, date)]);
    return viewOf(await loadTraining(ctx, [...prior, ...live]), date, dayNum);
  },
});

/** One historical read, shared across plan-day switches. Never depends on today's sets. */
export const recommendations = query({
  args: { key: v.string(), date: day },
  handler: async (ctx, { key, date }) => {
    checkDay(key, date);
    const data = await loadTraining(ctx, await historyBefore(ctx, date));
    const base = viewOf(data, date);
    if (base.kind !== 'day') return { base, alternatives: [], plan: null };
    const alternatives = base.days.filter(d => d.id !== base.day.id).map(d => viewOf(data, date, d.id, base.next));
    // Only the active plan rules are needed to evaluate new sets on the phone.
    const ids = new Set(base.days.map(d => d.id));
    const plan = {
      plans: data.plans.filter(p => p.num === base.plan.num),
      days: data.days.filter(d => ids.has(d.num)),
      exercises: data.exercises.filter(e => e.active && ids.has(e.dayNum)),
      supersets: data.supersets.filter(g => ids.has(g.dayNum)),
    };
    return { base, alternatives, plan };
  },
});

/** This is the only subscription invalidated by logging a set or ending rest. */
export const activeWorkout = query({
  args: { key: v.string(), date: day },
  handler: async (ctx, { key, date }) => {
    checkDay(key, date);
    return (await onDay(ctx, date)).filter(w => w.planDayNum !== null).map(w => ({
      ...w, note: null, externalId: null, logs: [], calories: null,
    }));
  },
});

/** One set of a planned exercise, into that date's workout for its plan day (started by the first set). */
export const logSet = mutation({
  args: {
    key: v.string(), date: day, exerciseNum: v.number(), weight: v.number(), reps: v.number(), at: v.number(),
    requestId: v.optional(v.string()), dayNum: v.optional(v.number()), expectedWorkout: v.optional(v.number()),
  },
  handler: async (ctx, { key, date, exerciseNum, weight, reps, at, requestId, dayNum, expectedWorkout }) => {
    checkGymKey(key);
    // The receipt lookup, set insertion and receipt write share one Convex transaction.
    if (requestId !== undefined) {
      if (!/^[a-zA-Z0-9-]{16,64}$/.test(requestId)) throw new ConvexError('Invalid set request id');
      const saved = await ctx.db.query('setReceipts').withIndex('by_request', (q) => q.eq('requestId', requestId)).unique();
      if (saved) return { workoutNum: saved.workoutNum, setNum: saved.setNum };
    }
    if (!isDay(date)) throw new ConvexError('date must look like 2026-11-15');
    if (!Number.isFinite(weight) || weight < -500 || weight > 1000) throw new ConvexError('weight must be from 0 to 1000 kg');
    if (!Number.isInteger(reps) || reps < 0 || reps > 1000) throw new ConvexError('reps must be a whole number');
    const doc = await ctx.db.query('planExercises').withIndex('by_num', (q) => q.eq('num', exerciseNum)).unique();
    if (!doc) throw new ConvexError('no such plan exercise');
    const e = planExerciseOf(doc);
    if (dayNum !== undefined && (dayNum !== e.dayId || !e.active)) throw new ConvexError('This exercise changed. Check the plan before retrying.');
    const now = Date.now();
    const sessions = (await ctx.db.query('workouts').withIndex('by_day', (q) => q.eq('day', date)).collect())
      .filter((w) => w.planDayNum === e.dayId);
    let workout = sessions.filter((w) => !w.deleted)
      .sort((a, b) => a.num - b.num)[0];
    if ((expectedWorkout !== undefined && expectedWorkout !== workout?.num)
      || (requestId && !workout && sessions.some((w) => w.deletedByPc && w.updatedAt >= at))) {
      throw new ConvexError('The original workout was removed. Check your history before retrying.');
    }
    if (workout) {
      requirePhoneOwner(workout);
    } else {
      const planDay = await ctx.db.query('planDays').withIndex('by_num', (q) => q.eq('num', e.dayId)).unique();
      const id = await ctx.db.insert('workouts', {
        num: await nextNum(ctx), day: date, start: at, end: null, name: planDay?.name ?? 'Workout', kind: 'strength', minutes: null, calories: null,
        note: null, source: 'manual', externalId: null, planDayNum: e.dayId, sets: [], logs: [], createdAt: now, updatedAt: now, origin: 'gym',
      });
      workout = (await ctx.db.get(id)) as Doc<'workouts'>;
    }
    const names = new Set([e.name, ...e.aliases].map((n) => n.toLowerCase()));
    const existing = workout.sets.filter((s) => names.has(s.exercise.toLowerCase()));
    const exercise = existing[0]?.exercise ?? e.name;
    const position = existing[0]?.position ?? Math.max(0, ...workout.sets.map((s) => s.position)) + 1;
    const num = await nextNum(ctx);
    const set = {
      num, exercise, position, setNo: existing.length + 1, reps, weight: weight === 0 && e.bodyweight ? null : weight,
      rpe: null, seconds: null, distance: null, flag: null, at,
    };
    // A set after "Finish" opens the workout again.
    await ctx.db.patch(workout._id, { sets: [...workout.sets, set], end: null, minutes: null, updatedAt: now });
    await invalidateReports(ctx, workout.day);
    if (requestId) await ctx.db.insert('setReceipts', { requestId, workoutNum: workout.num, setNum: num });
    return { workoutNum: workout.num, setNum: num };
  },
});

/** Skip/Done on the rest timer: the rest after the latest set that day ends now, not at the next set. */
export const endRest = mutation({
  args: { key: v.string(), date: day, at: v.number() },
  handler: async (ctx, { key, date, at }) => {
    checkGymKey(key);
    if (!isDay(date)) throw new ConvexError('date must look like 2026-11-15');
    const workouts = (await ctx.db.query('workouts').withIndex('by_day', (q) => q.eq('day', date)).collect()).filter((w) => w.origin === 'gym' && !w.deleted && w.end === null);
    let latest: { w: Doc<'workouts'>; num: number; at: number } | null = null;
    for (const w of workouts) for (const s of w.sets) if (s.at !== null && s.at <= at && (!latest || s.at > latest.at)) latest = { w, num: s.num, at: s.at };
    if (!latest) return null;
    const { w, num } = latest;
    await ctx.db.patch(w._id, { sets: w.sets.map((s) => (s.num === num ? { ...s, restEnd: at } : s)), updatedAt: Date.now() });
    await invalidateReports(ctx, w.day);
    return { workoutNum: w.num, setNum: num };
  },
});

export const deleteSet = mutation({
  args: { key: v.string(), workoutNum: v.number(), setNum: v.number() },
  handler: async (ctx, { key, workoutNum, setNum }) => {
    checkGymKey(key);
    const w = await workoutByNum(ctx, workoutNum);
    const gone = w.sets.find((s) => s.num === setNum);
    if (!gone) throw new ConvexError('no such set');
    // Number the rest of that exercise's sets again.
    let n = 0;
    const sets = w.sets.filter((s) => s.num !== setNum).map((s) => (s.exercise === gone.exercise ? { ...s, setNo: ++n } : s));
    // A workout started here and emptied again was a mistake: it goes, so the day is free again.
    await ctx.db.patch(w._id, { sets, updatedAt: Date.now(), ...(!sets.length && w.origin === 'gym' ? { deleted: true } : {}) });
    await invalidateReports(ctx, w.day);
    // The set as it was, so Undo can put it back.
    return gone;
  },
});

/** Undo of deleteSet: the set goes back where it was, and the sets after it move up again. */
export const restoreSet = mutation({
  args: { key: v.string(), workoutNum: v.number(), set },
  handler: async (ctx, { key, workoutNum, set: back }) => {
    checkGymKey(key);
    // An emptied workout was marked deleted: Undo brings it back too.
    const w = await ctx.db.query('workouts').withIndex('by_num', (q) => q.eq('num', workoutNum)).unique();
    if (!w) throw new ConvexError('no such workout');
    requirePhoneOwner(w);
    if (w.sets.some((s) => s.num === back.num)) return;
    const sets = w.sets.map((s) => (s.exercise === back.exercise && s.setNo >= back.setNo ? { ...s, setNo: s.setNo + 1 } : s));
    await ctx.db.patch(w._id, { sets: [...sets, back], deleted: false, updatedAt: Date.now() });
    await invalidateReports(ctx, w.day);
  },
});

/** Fix a logged set: its weight, reps, or how hard it was (RPE; null clears it). */
export const editSet = mutation({
  args: { key: v.string(), workoutNum: v.number(), setNum: v.number(), weight: v.optional(v.number()), reps: v.optional(v.number()), rpe: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, { key, workoutNum, setNum, weight, reps, rpe }) => {
    checkGymKey(key);
    if (weight !== undefined && (!Number.isFinite(weight) || weight < -500 || weight > 1000)) throw new ConvexError('weight must be from 0 to 1000 kg');
    if (reps !== undefined && (!Number.isInteger(reps) || reps < 0 || reps > 1000)) throw new ConvexError('reps must be a whole number');
    if (rpe !== undefined && rpe !== null && (!Number.isFinite(rpe) || rpe < 1 || rpe > 10)) throw new ConvexError('RPE must be from 1 to 10');
    const w = await workoutByNum(ctx, workoutNum);
    const old = w.sets.find((s) => s.num === setNum);
    if (!old) throw new ConvexError('no such set');
    const sets = w.sets.map((s) =>
      s.num !== setNum
        ? s
        : {
            ...s,
            // Bodyweight with nothing added stays "BW" (null), as logSet stores it.
            ...(weight !== undefined ? { weight: weight === 0 && s.weight === null ? null : weight } : {}),
            ...(reps !== undefined ? { reps } : {}),
            ...(rpe !== undefined ? { rpe } : {}),
          },
    );
    await ctx.db.patch(w._id, { sets, updatedAt: Date.now() });
    await invalidateReports(ctx, w.day);
    return { weight: old.weight, reps: old.reps, rpe: old.rpe };
  },
});

/** The rest timer's length for an exercise, from now on. */
export const setRest = mutation({
  args: { key: v.string(), exerciseNum: v.number(), seconds: v.number() },
  handler: async (ctx, { key, exerciseNum, seconds }) => {
    checkGymKey(key);
    if (!Number.isInteger(seconds) || seconds < 10 || seconds > 900) throw new ConvexError('rest must be 10 s to 15 min');
    const doc = await ctx.db.query('planExercises').withIndex('by_num', (q) => q.eq('num', exerciseNum)).unique();
    if (!doc) throw new ConvexError('no such plan exercise');
    await ctx.db.patch(doc._id, { restSeconds: seconds });
  },
});

export const finish = mutation({
  args: { key: v.string(), workoutNum: v.number(), end: v.number() },
  handler: async (ctx, { key, workoutNum, end }) => {
    checkGymKey(key);
    const w = await workoutByNum(ctx, workoutNum);
    if (!w.sets.length) throw new ConvexError('Log a set first');
    const done = { ...w, end };
    await ctx.db.patch(w._id, { end, minutes: minutesOf(done), updatedAt: Date.now() });
    await invalidateReports(ctx, w.day);
  },
});

async function recap(ctx: QueryCtx, workoutNum: number, prepare?: MutationCtx) {
  const w = await ctx.db.query('workouts').withIndex('by_num', q => q.eq('num', workoutNum)).unique();
  if (!w || w.deleted) throw new ConvexError('no such workout');
  const data = await loadTraining(ctx, []);
  const plan = planOfDay(data, w.planDayNum)?.num ?? activePlan(data)?.num ?? null;
  const planSource = sourceOf(data, plan);
  // Changes to aliases, goals or exercise rules can alter even an old recap.
  const context = JSON.stringify([1, planSource.planDays(), planSource.planExercises()]);
  const key = 'summary-' + workoutNum;
  const cached = await report<Summary>(ctx, key, w.day, context);
  if (cached) return { result: cached, w };
  data.workouts = await ctx.db.query('workouts').withIndex('by_day', q => q.lte('day', w.day))
    .filter(q => q.neq(q.field('deleted'), true)).collect();
  const source = sourceOf(data, plan);
  const previous = pickPrevious(source, w, data.workouts);
  const result = summarize(source, w, previous, previous ? (previous.minutes ?? minutesOf(previous)) : null);
  if (prepare && w.end !== null) await saveReport(prepare, key, w.day, context, result);
  return { result, w, workouts: data.workouts };
}

// Run separately from finish so a report failure can never undo a saved workout.
// Reuse the same history read for the strength trend and the recap.
export const prepareReports = mutation({
  args: { key: v.string(), workoutNum: v.number(), ...preferences },
  handler: async (ctx, { key, workoutNum, standards = 'men', bodyweight }) => {
    checkGymKey(key);
    const { w, workouts } = await recap(ctx, workoutNum, ctx);
    if (workouts && w.end !== null) await scoreReport(ctx, w.day, standards, bodyweight, { ctx, workouts });
  },
});

export const summary = query({
  args: { key: v.string(), workoutNum: v.number() },
  handler: async (ctx, { key, workoutNum }) => {
    checkGymKey(key);
    return (await recap(ctx, workoutNum)).result;
  },
});

/** The last workouts, newest first, to open their summaries. */
export const recent = query({
  args: { key: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { key, limit }) => {
    checkGymKey(key);
    const all = await ctx.db.query('workouts').withIndex('by_day').order('desc').filter((q) => q.neq(q.field('deleted'), true)).take(Math.min(limit ?? 12, 50));
    return all.map((w) => ({ num: w.num, day: w.day, name: w.name, sets: w.sets.length, minutes: w.minutes ?? minutesOf(w), finished: w.end !== null, origin: w.origin }));
  },
});

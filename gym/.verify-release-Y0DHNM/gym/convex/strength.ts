// Strength score and strength balance for the phone: every group's score from the last 90
// days, how the groups compare, and the overall score week by week. The maths is the PC's
// own (tracker/src/strength.ts), with a bounded 26-week trend.
import { ConvexError, v } from 'convex/values';
import { query } from './_generated/server';
import { checkGymKey } from './access';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { report, saveReport } from './lib/reports';
import { LAPSE_DAYS, shiftDay, type Standards, strengthBalance, strengthFocus, strengthGains, strengthScores, strengthTrend } from '../../tracker/src/strength.ts';

const POINTS = 26;
const STEP = 7;
const earliest = (date: string) => shiftDay(date, -((POINTS - 1) * STEP + LAPSE_DAYS));
type Weight = { day: string; weight: number };

function calculate(workouts: Doc<'workouts'>[], weights: Weight[], date: string, standards: Standards, bodyweight?: number) {
  const sets = workouts.filter((w) => w.kind === 'strength').flatMap((w) => w.sets.map((s) => ({ day: w.day, exercise: s.exercise, weight: s.weight, reps: s.reps, flag: s.flag })));
  const fallback = bodyweight ?? null;
  const now = strengthScores(sets, weights, date, standards, fallback);
  const balance = strengthBalance(now);
  const trend = strengthTrend(sets, weights, date, standards, fallback, POINTS, STEP);
  return {
    standards,
    bodyweight: now.bodyweight,
    /** True when the weight came from the phone, not a weigh-in. */
    bodyweightGiven: !weights.length && now.bodyweight !== null,
    scores: now,
    balance,
    focus: strengthFocus(now, balance),
    trend,
    gains: strengthGains(trend),
  };
}

export const preferences = {
  standards: v.optional(v.union(v.literal('men'), v.literal('women'))),
  bodyweight: v.optional(v.number()),
};

export async function scoreReport(ctx: QueryCtx, date: string, standards: Standards, bodyweight?: number,
  prepare?: { ctx: MutationCtx; workouts: Doc<'workouts'>[] }) {
  if (bodyweight !== undefined && !(bodyweight >= 25 && bodyweight <= 300)) throw new ConvexError('bodyweight must be 25 to 300 kg');
  const weights = (await ctx.db.query('weighIns').collect()).map(({ day, weight }) => ({ day, weight }));
  const context = JSON.stringify([1, standards, weights.length ? null : bodyweight, weights]);
  const key = 'strength-' + standards;
  const cached = await report<ReturnType<typeof calculate>>(ctx, key, date, context);
  if (cached) return cached;
  const from = earliest(date);
  const rows = prepare?.workouts.filter(w => w.day >= from && w.day <= date) ??
    await ctx.db.query('workouts').withIndex('by_day', q => q.gte('day', from).lte('day', date))
      .filter(q => q.neq(q.field('deleted'), true)).collect();
  // Preserve the original order for tie-breaking on equal scores.
  const result = calculate(rows.sort((a, b) => a._creationTime - b._creationTime), weights, date, standards, bodyweight);
  if (prepare) await saveReport(prepare.ctx, key, date, context, result);
  return result;
}

export const scores = query({
  args: { key: v.string(), date: v.string(), ...preferences },
  handler: async (ctx, { key, date, standards = 'men', bodyweight }) => {
    checkGymKey(key);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ConvexError('date must look like 2026-11-15');
    return scoreReport(ctx, date, standards, bodyweight);
  },
});

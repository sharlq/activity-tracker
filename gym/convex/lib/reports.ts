import type { MutationCtx, QueryCtx } from '../_generated/server';
import { getDocumentSize } from 'convex/values';

// Cap the read cost of invalidating a whole range after a backdated correction.
const MAX_REPORTS = 40;
const MAX_BYTES = 96 * 1024;

export async function report<T>(ctx: QueryCtx, key: string, day: string, context: string): Promise<T | null> {
  const row = await ctx.db.query('reports').withIndex('by_key', q => q.eq('key', key)).unique();
  return row && row.day === day && row.context === context ? row.result as T : null;
}

export async function saveReport(ctx: MutationCtx, key: string, day: string, context: string, result: unknown) {
  const row = { key, day, context, result };
  if (getDocumentSize(row as Parameters<typeof getDocumentSize>[0]) > MAX_BYTES) return;
  const old = await ctx.db.query('reports').withIndex('by_key', q => q.eq('key', key)).unique();
  if (old) await ctx.db.delete(old._id);
  // A bounded FIFO of keys avoids re-reading every cached result on insertion.
  const index = await ctx.db.query('reportQueue').first();
  const keys = [...(index?.keys ?? []).filter(k => k !== key), key];
  if (keys.length > MAX_REPORTS) {
    const expired = keys.shift()!;
    const entry = await ctx.db.query('reports').withIndex('by_key', q => q.eq('key', expired)).unique();
    if (entry) await ctx.db.delete(entry._id);
  }
  if (index) await ctx.db.patch(index._id, { keys });
  else await ctx.db.insert('reportQueue', { keys });
  await ctx.db.insert('reports', { ...row, result });
}

/** Older recaps cannot depend on newer workouts. Empty ranges read no reports. */
export async function invalidateReports(ctx: MutationCtx, ...days: string[]) {
  if (!days.length) return;
  const from = days.sort()[0]!;
  const stale = await ctx.db.query('reports').withIndex('by_day', q => q.gte('day', from)).collect();
  for (const row of stale) await ctx.db.delete(row._id);
}

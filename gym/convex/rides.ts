// Car rides from the iPhone: the Shortcut posts to /ride (http.ts), رقيب pulls with ridesSince.
import { ConvexError, v } from 'convex/values';
import { internalMutation, query } from './_generated/server';
import { checkSyncKey } from './access';

/** A ride event; `at` is when it happened, defaulting to when it arrived. */
export const add = internalMutation({
  args: { kind: v.union(v.literal('start'), v.literal('end')), at: v.number() },
  handler: async (ctx, { kind, at }) => {
    const receivedAt = Date.now();
    // A clock far off (or a typo) would make a ride days long.
    if (Math.abs(at - receivedAt) > 3 * 24 * 60 * 60_000) throw new ConvexError('at is more than 3 days from now');
    await ctx.db.insert('rideEvents', { kind, at, receivedAt });
  },
});

/** Events that arrived after `since` (ms), oldest first, for رقيب's sync. */
export const ridesSince = query({
  args: { key: v.string(), since: v.number() },
  handler: async (ctx, { key, since }) => {
    checkSyncKey(key);
    const rows = await ctx.db.query('rideEvents').withIndex('by_received', (q) => q.gt('receivedAt', since)).take(500);
    return rows.map(({ kind, at, receivedAt }) => ({ kind, at, receivedAt }));
  },
});

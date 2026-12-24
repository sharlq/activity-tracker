// What iPhone Shortcuts send (http.ts): car rides (/ride) and apps opening and closing (/app).
// رقيب pulls them with ridesSince and appsSince.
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

const MAX_APP_NAME = 40;

/** An app opening or closing on the iPhone; `at` defaults to when it arrived. */
export const addApp = internalMutation({
  args: { app: v.string(), kind: v.union(v.literal('open'), v.literal('close')), at: v.number() },
  handler: async (ctx, { app, kind, at }) => {
    const receivedAt = Date.now();
    const name = app.trim().slice(0, MAX_APP_NAME);
    if (!name) throw new ConvexError('app is empty');
    if (Math.abs(at - receivedAt) > 3 * 24 * 60 * 60_000) throw new ConvexError('at is more than 3 days from now');
    await ctx.db.insert('appEvents', { app: name, kind, at, receivedAt });
  },
});

/** App events that arrived after `since` (ms), oldest first, for رقيب's sync. */
export const appsSince = query({
  args: { key: v.string(), since: v.number() },
  handler: async (ctx, { key, since }) => {
    checkSyncKey(key);
    const rows = await ctx.db.query('appEvents').withIndex('by_received', (q) => q.gt('receivedAt', since)).take(1000);
    return rows.map(({ app, kind, at, receivedAt }) => ({ app, kind, at, receivedAt }));
  },
});

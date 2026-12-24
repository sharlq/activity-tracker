// Orders for رقيب from the phone ("log machboos for lunch", "move tomorrow's gym to 6"). They
// come in by an iPhone Shortcut (http.ts /order) or the Orders screen, wait here while the PC is
// off, and رقيب takes them one at a time (next), runs each through Claude Code on the PC, and
// writes back what happened (finish). See tracker/src/orders.ts.
import { ConvexError, v } from 'convex/values';
import type { MutationCtx } from './_generated/server';
import { internalMutation, internalQuery, mutation, query } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { checkGymKey, checkSyncKey } from './access';

export const MAX_ORDER = 2000;
const MAX_REPLY = 4000;
/** A run this old was cut off (the PC went to sleep or رقيب stopped): it's marked failed, not run twice. */
export const STALE_RUN_MS = 30 * 60_000;

async function insert(ctx: MutationCtx, raw: string): Promise<Id<'orders'>> {
  const text = raw.trim();
  if (!text) throw new ConvexError('the order is empty');
  if (text.length > MAX_ORDER) throw new ConvexError(`the order is longer than ${MAX_ORDER} characters`);
  return ctx.db.insert('orders', { text, createdAt: Date.now(), status: 'queued' });
}

const view = (o: { _id: Id<'orders'>; text: string; createdAt: number; status: string; startedAt?: number; finishedAt?: number; reply?: string }) => ({
  id: o._id,
  text: o.text,
  createdAt: o.createdAt,
  status: o.status,
  startedAt: o.startedAt ?? null,
  finishedAt: o.finishedAt ?? null,
  reply: o.reply ?? null,
});

/** From the Shortcut (http.ts), after its key was checked there. */
export const addFromHttp = internalMutation({
  args: { text: v.string() },
  handler: async (ctx, { text }) => insert(ctx, text),
});

/** The newest orders, for the Shortcut's "what happened" (http.ts GET /order). */
export const recent = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => (await ctx.db.query('orders').withIndex('by_created').order('desc').take(Math.min(Math.max(1, limit), 50))).map(view),
});

// ------------------------------------------------------------------ the Orders screen (gym key)

export const list = query({
  args: { key: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { key, limit }) => {
    checkGymKey(key);
    const rows = await ctx.db.query('orders').withIndex('by_created').order('desc').take(Math.min(Math.max(1, limit ?? 30), 100));
    return rows.map(view);
  },
});

export const add = mutation({
  args: { key: v.string(), text: v.string() },
  handler: async (ctx, { key, text }) => {
    checkGymKey(key);
    return insert(ctx, text);
  },
});

/** Only while it's still waiting: once the PC has it, it's too late. */
export const cancel = mutation({
  args: { key: v.string(), id: v.id('orders') },
  handler: async (ctx, { key, id }) => {
    checkGymKey(key);
    const o = await ctx.db.get(id);
    if (!o) throw new ConvexError('no such order');
    if (o.status !== 'queued') throw new ConvexError('the PC has already taken it');
    await ctx.db.patch(id, { status: 'cancelled', finishedAt: Date.now() });
  },
});

// ------------------------------------------------------------------ the PC (sync key)

/** How many wait, so the PC can skip the heavier call when there's nothing. */
export const waiting = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    checkSyncKey(key);
    const queued = await ctx.db.query('orders').withIndex('by_status', (q) => q.eq('status', 'queued')).take(100);
    const running = await ctx.db.query('orders').withIndex('by_status', (q) => q.eq('status', 'running')).take(100);
    return { queued: queued.length, running: running.length };
  },
});

/**
 * Takes the oldest waiting order and marks it running, in one step so it never runs twice.
 * Runs cut off long ago are closed as failed first. Null when nothing waits.
 */
export const next = mutation({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    checkSyncKey(key);
    const now = Date.now();
    for (const o of await ctx.db.query('orders').withIndex('by_status', (q) => q.eq('status', 'running')).take(100)) {
      if (now - (o.startedAt ?? o.createdAt) > STALE_RUN_MS) {
        await ctx.db.patch(o._id, { status: 'failed', finishedAt: now, reply: 'Cut off: the PC stopped while it was running. Check what got done, and send it again if needed.' });
      }
    }
    const o = await ctx.db.query('orders').withIndex('by_status', (q) => q.eq('status', 'queued')).order('asc').first();
    if (!o) return null;
    await ctx.db.patch(o._id, { status: 'running', startedAt: now });
    return { id: o._id, text: o.text, createdAt: o.createdAt };
  },
});

export const finish = mutation({
  args: { key: v.string(), id: v.id('orders'), ok: v.boolean(), reply: v.string() },
  handler: async (ctx, { key, id, ok, reply }) => {
    checkSyncKey(key);
    const o = await ctx.db.get(id);
    if (!o) throw new ConvexError('no such order');
    const text = reply.length > MAX_REPLY ? `${reply.slice(0, MAX_REPLY - 1)}…` : reply;
    await ctx.db.patch(id, { status: ok ? 'done' : 'failed', finishedAt: Date.now(), reply: text });
  },
});

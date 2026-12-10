// Web addresses for iPhone Shortcuts, outside the app. Both take "Authorization: Bearer <RIDE_KEY>"
// and an optional "at" (ms, or a date like 2026-12-10T08:00:00+03:00); without it, now.
//   POST /ride  {"kind": "start" | "end"}                    the car's Bluetooth connecting or not
//   POST /app   {"app": "Instagram", "kind": "open" | "close"}  an app opening or closing
import { ConvexError } from 'convex/values';
import { httpRouter } from 'convex/server';
import { internal } from './_generated/api';
import { httpAction } from './_generated/server';
import { checkRideKey } from './access';

const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** The key check, the JSON body, and "at"; or the reply to send instead. */
async function readEvent(request: Request): Promise<{ body: Record<string, unknown>; at: number } | Response> {
  try {
    checkRideKey((request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim());
  } catch (error) {
    return reply(401, { error: error instanceof ConvexError ? String(error.data) : 'wrong key' });
  }
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return reply(400, { error: 'expected JSON' });
  }
  const raw = body['at'];
  const at = raw === undefined || raw === null || raw === '' ? Date.now() : typeof raw === 'number' ? raw : Date.parse(String(raw));
  if (!Number.isFinite(at)) return reply(400, { error: 'at is not a date' });
  return { body, at };
}

const http = httpRouter();

http.route({
  path: '/app',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    const read = await readEvent(request);
    if (read instanceof Response) return read;
    const { body, at } = read;
    const app = typeof body['app'] === 'string' ? body['app'].trim() : '';
    const kind = typeof body['kind'] === 'string' ? body['kind'].trim().toLowerCase() : '';
    if (!app) return reply(400, { error: 'app is missing' });
    if (kind !== 'open' && kind !== 'close') return reply(400, { error: 'kind must be "open" or "close"' });
    try {
      await ctx.runMutation(internal.rides.addApp, { app, kind, at });
    } catch (error) {
      return reply(400, { error: error instanceof ConvexError ? String(error.data) : 'could not save' });
    }
    return reply(200, { ok: true, app, kind, at });
  }),
});

http.route({
  path: '/ride',
  method: 'POST',
  handler: httpAction(async (ctx, request) => {
    try {
      checkRideKey((request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim());
    } catch (error) {
      return reply(401, { error: error instanceof ConvexError ? String(error.data) : 'wrong key' });
    }
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return reply(400, { error: 'expected JSON like {"kind": "start"}' });
    }
    const kind = typeof body['kind'] === 'string' ? body['kind'].trim().toLowerCase() : '';
    if (kind !== 'start' && kind !== 'end') return reply(400, { error: 'kind must be "start" or "end"' });
    const raw = body['at'];
    const at = raw === undefined || raw === null || raw === '' ? Date.now() : typeof raw === 'number' ? raw : Date.parse(String(raw));
    if (!Number.isFinite(at)) return reply(400, { error: 'at is not a date' });
    try {
      await ctx.runMutation(internal.rides.add, { kind, at });
    } catch (error) {
      return reply(400, { error: error instanceof ConvexError ? String(error.data) : 'could not save' });
    }
    return reply(200, { ok: true, kind, at });
  }),
});

export default http;

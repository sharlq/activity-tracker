import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Logger } from './logger.ts';
import type { Order } from './orders.ts';
import { ALLOWED_TOOLS, claudeArgs, findClaude, orderPrompt, orderSettings, orderTaker, readClaudeOutput, takeOrders } from './orders.ts';

const target = { url: 'https://a.convex.cloud', syncKey: 'k'.repeat(24) };

/** A fake Convex: `next` hands out the queue, `finish` records what came back. */
function fakeConvex(queue: Order[]) {
  const finished: Array<{ id: string; ok: boolean; reply: string }> = [];
  const fetch = async (_url: string, init: { body: string }) => {
    const { path, args } = JSON.parse(init.body) as { path: string; args: Record<string, unknown> };
    assert.equal(args['key'], target.syncKey);
    let value: unknown = null;
    if (path === 'orders:next') value = queue.shift() ?? null;
    else if (path === 'orders:finish') finished.push({ id: args['id'] as string, ok: args['ok'] as boolean, reply: args['reply'] as string });
    else throw new Error(`unexpected ${path}`);
    return { ok: true, status: 200, json: async () => ({ status: 'success', value }) };
  };
  return { fetch, finished };
}

test('orderPrompt: says when it was sent, and now too when it waited', () => {
  const sent = new Date(2026, 11, 10, 8, 15).getTime();
  const fresh = orderPrompt({ id: 'a', text: 'log breakfast 7-8', createdAt: sent }, sent + 60_000);
  assert.match(fresh, /sent 2026-12-10 08:15 \(Thursday\):\n\nlog breakfast 7-8$/);
  assert.doesNotMatch(fresh, /it is now/);
  const late = orderPrompt({ id: 'a', text: 'x', createdAt: sent }, new Date(2026, 11, 11, 17, 2).getTime());
  assert.match(late, /it is now 2026-12-11 17:02 \(Friday\)/);
});

test('readClaudeOutput: the reply when it worked, the reason when not', () => {
  assert.deepEqual(readClaudeOutput('{"type":"result","subtype":"success","is_error":false,"result":"Logged lunch."}\n', 0, ''), { ok: true, reply: 'Logged lunch.' });
  assert.deepEqual(readClaudeOutput('{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}', 1, ''), { ok: false, reply: 'Not logged in · Please run /login' });
  assert.deepEqual(readClaudeOutput('{"subtype":"error_max_turns","is_error":true}', 1, ''), { ok: false, reply: 'Claude stopped (error_max_turns).' });
  const broken = readClaudeOutput('', 1, 'something broke\n');
  assert.equal(broken.ok, false);
  assert.match(broken.reply, /code 1: something broke/);
  assert.match(readClaudeOutput('', null, '').reply, /was stopped/);
});

test('claudeArgs: unattended, refusing anything but رقيب commands, the order on stdin', () => {
  const args = claudeArgs('C:\\data\\order-instructions.md');
  assert.ok(args.includes('-p'));
  assert.deepEqual(args.slice(args.indexOf('--permission-mode'), args.indexOf('--permission-mode') + 2), ['--permission-mode', 'dontAsk']);
  assert.ok(!args.some((a) => /dangerously|bypass/i.test(a)));
  assert.deepEqual(args.slice(-ALLOWED_TOOLS.length), ALLOWED_TOOLS);
  assert.ok(ALLOWED_TOOLS.every((t) => /^(Bash|PowerShell)\(node tracker\/dist\/main\.js (task add|goal add|plan add|food add|log):\*\)$/.test(t)));
});

test('takeOrders: runs each in turn and writes back the reply; a throw is a failure', async () => {
  const { fetch, finished } = fakeConvex([
    { id: 'o1', text: 'log lunch', createdAt: 1 },
    { id: 'o2', text: 'explode', createdAt: 2 },
  ]);
  const seen: string[] = [];
  const r = await takeOrders(
    target,
    async (o) => {
      seen.push(o.text);
      if (o.text === 'explode') throw new Error('boom');
      return { ok: true, reply: 'Logged.' };
    },
    { fetch },
  );
  assert.deepEqual(seen, ['log lunch', 'explode']);
  assert.deepEqual(r, { ran: 2, failed: 1 });
  assert.deepEqual(finished, [
    { id: 'o1', ok: true, reply: 'Logged.' },
    { id: 'o2', ok: false, reply: 'Failed: boom' },
  ]);
});

test('orderSettings and findClaude: the configured Claude, or none when it is missing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orders-'));
  try {
    assert.deepEqual(orderSettings(dir), { claude: null, enabled: false });
    writeFileSync(join(dir, 'gym-sync.json'), '{');
    assert.equal(orderSettings(dir).enabled, false);
    const exe = join(dir, 'claude.exe');
    writeFileSync(exe, '');
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ url: target.url, syncKey: target.syncKey, claude: exe, orders: false }));
    assert.deepEqual(orderSettings(dir), { claude: exe, enabled: false });
    assert.equal(findClaude(exe), exe);
    assert.equal(findClaude(join(dir, 'nope.exe')), null);
    // Found on PATH when nothing is configured.
    if (process.platform === 'win32') assert.equal(findClaude(null, { PATH: dir }), exe);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('takeOrders stops if permission changes while an order is in flight', async () => {
  const { fetch, finished } = fakeConvex([{ id: '1', text: 'test', createdAt: 0 }]);
  let checks = 0;
  const result = await takeOrders(target, async () => assert.fail('disabled order was run'), { fetch, enabled: () => ++checks === 1 });
  assert.equal(result.failed, 1);
  assert.equal(finished[0]?.ok, false);
});

test('orderTaker requires explicit opt-in and runs one batch at a time', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orders-'));
  const logger = new Logger({ file: join(dir, 'log.txt') });
  try {
    let calls = 0;
    let release: () => void = () => {};
    const take = (async () => {
      calls++;
      await new Promise<void>((r) => (release = r));
      return { ran: 0, failed: 0 };
    }) as unknown as typeof takeOrders;
    const tick = orderTaker(dir, logger, { take });
    assert.equal(tick('start'), null);
    for (const orders of [undefined, null, 'true', 1, false]) {
      writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ ...target, orders }));
      assert.equal(tick('start'), null);
    }
    assert.equal(calls, 0);
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ ...target, orders: true }));
    const first = tick('start');
    assert.ok(first);
    assert.equal(tick('every minute'), null, 'still running');
    release();
    await first;
    assert.equal(calls, 1);
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ url: target.url, syncKey: target.syncKey, orders: false }));
    assert.equal(tick('every minute'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('orderTaker: with no Claude Code found, each order fails saying so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orders-'));
  try {
    writeFileSync(join(dir, 'gym-sync.json'), JSON.stringify({ ...target, orders: true }));
    const replies: string[] = [];
    const take = (async (_t, run) => {
      replies.push((await run({ id: 'o', text: 'x', createdAt: 0 }, 0)).reply);
      return { ran: 1, failed: 1 };
    }) as typeof takeOrders;
    await orderTaker(dir, new Logger({ file: join(dir, 'log.txt') }), { take, find: () => null })('start');
    assert.match(replies[0] as string, /isn't installed/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

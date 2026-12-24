// Orders from the phone ("log machboos for lunch", "add a task for tomorrow"): sent to the gym
// app on Convex (gym/convex/orders.ts) by an iPhone Shortcut or the Orders screen, they wait
// there while the PC is off. While رقيب runs it asks every minute for the next one, hands it
// to Claude Code in the background (claude -p), and
// writes Claude's reply back so the phone can show it.
//
// Only the listed journal commands are pre-approved for unattended orders.
//
// Uses gym-sync.json in the data folder, like the gym sync, with two optional fields:
//   "claude": "C:\\path\\to\\claude.exe"   which Claude Code to run (else found on PATH)
//   "orders": true                          opt into phone orders
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GymTarget } from './gymSync.ts';
import { convexMutation, GYM_SYNC_FILE, loadGymTarget } from './gymSync.ts';
import type { Logger } from './logger.ts';

/** How often رقيب asks for new orders while it runs. */
export const ORDER_POLL_MS = 60_000;
/** A run longer than this is stopped and reported as failed. */
export const ORDER_TIMEOUT_MS = 10 * 60_000;

/** The project folder: tracker/src or tracker/dist, two up. */
export const PROJECT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export interface Order {
  id: string;
  text: string;
  createdAt: number;
}

export interface OrderResult {
  ok: boolean;
  reply: string;
}

export type RunOrder = (order: Order, now: number) => Promise<OrderResult>;

/** What Claude may do on its own. Everything else is refused, never asked. */
const COMMANDS = ['task add', 'goal add', 'plan add', 'food add', 'log'];
export const ALLOWED_TOOLS = COMMANDS.flatMap((cmd) =>
  ['Bash', 'PowerShell'].map((shell) => `${shell}(node tracker/dist/main.js ${cmd}:*)`));

export const ORDER_INSTRUCTIONS = `You are running unattended on the user's PC, carrying out an order they sent from their phone to رقيب (Raqib), their activity tracker. Nobody is there to answer questions.

- Run one supported command from the project folder prefixed with node tracker/dist/main.js. No other tools, shell operators, substitutions or redirection.
  task add "text" [--date YYYY-MM-DD]
  goal add "text" [--date YYYY-MM-DD]
  plan add HH:MM-HH:MM "text" [--date YYYY-MM-DD]
  food add "text" [--meal breakfast|lunch|dinner|snack] [--kcal N] [--date YYYY-MM-DD]
  log HH:MM-HH:MM "text" [--date YYYY-MM-DD]
- Only act on رقيب's data. Never change code or settings.
- The order may have waited while the PC was off. Words like "today", "now", "this morning" or "at 6" mean relative to when it was sent, which is given with it.
- If the order is unclear, or would remove or overwrite a lot, do nothing and say what you need instead.
- Refuse edits, deletions and requests outside the supported actions.
- End with a short reply for the phone: one to three sentences in the order's language, saying what you did (or why not). No markdown tables.`;

function stamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (${d.toLocaleDateString('en', { weekday: 'long' })})`;
}

/** What Claude is given: the order, and when it was sent against now. */
export function orderPrompt(order: Order, now: number): string {
  const waited = now - order.createdAt > 5 * 60_000;
  return `Order from the phone, sent ${stamp(order.createdAt)}${waited ? `; it is now ${stamp(now)}` : ''}:\n\n${order.text}`;
}

/** Reads the optional "claude" and "orders" fields of gym-sync.json. */
export function orderSettings(dir: string): { claude: string | null; enabled: boolean } {
  try {
    const raw = JSON.parse(readFileSync(join(dir, GYM_SYNC_FILE), 'utf8')) as Record<string, unknown>;
    return { claude: typeof raw['claude'] === 'string' && raw['claude'] ? raw['claude'] : null, enabled: raw['orders'] === true };
  } catch {
    return { claude: null, enabled: false };
  }
}

function newestBundled(env: NodeJS.ProcessEnv): string | null {
  // The desktop app keeps its own copy under Claude-Data\<profile>\claude-code\<version>\<build>\claude.exe.
  const base = env['LOCALAPPDATA'] ? join(env['LOCALAPPDATA'], 'Claude-Data') : null;
  if (!base || !existsSync(base)) return null;
  const found: { path: string; version: number[]; time: number }[] = [];
  const dirs = (p: string) => {
    try {
      return readdirSync(p, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    } catch {
      return [];
    }
  };
  for (const profile of dirs(base)) {
    const cc = join(base, profile, 'claude-code');
    for (const version of dirs(cc)) {
      for (const build of dirs(join(cc, version))) {
        const exe = join(cc, version, build, 'claude.exe');
        if (existsSync(exe)) found.push({ path: exe, version: version.split('.').map(Number), time: statSync(exe).mtimeMs });
      }
    }
  }
  found.sort((a, b) => {
    for (let i = 0; i < Math.max(a.version.length, b.version.length); i++) {
      const d = (b.version[i] ?? 0) - (a.version[i] ?? 0);
      if (d) return d;
    }
    return b.time - a.time;
  });
  return found[0]?.path ?? null;
}

/**
 * Which Claude Code to run: the one set in gym-sync.json, else one on PATH or from the native
 * installer (~/.local/bin), else the desktop app's own copy. Null when there's none.
 */
export function findClaude(configured: string | null, env: NodeJS.ProcessEnv = process.env): string | null {
  if (configured) return existsSync(configured) ? configured : null;
  const names = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  const dirs = [...(env['PATH'] ?? env['Path'] ?? '').split(delimiter).filter(Boolean), join(homedir(), '.local', 'bin')];
  for (const d of dirs) {
    for (const n of names) {
      const p = join(d, n);
      if (!existsSync(p)) continue;
      // npm's claude.cmd wraps a real claude.exe: run that, with no shell in between.
      const inner = join(d, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
      return n === 'claude.cmd' && existsSync(inner) ? inner : p;
    }
  }
  return newestBundled(env);
}

/** The arguments for one unattended run; the order itself goes in on stdin. */
export function claudeArgs(instructionsFile: string): string[] {
  return [
    '-p',
    '--output-format', 'json',
    '--permission-mode', 'dontAsk',
    '--strict-mcp-config',
    '--tools', 'Bash,PowerShell',
    '--no-session-persistence',
    '--append-system-prompt-file', instructionsFile,
    '--allowedTools', ...ALLOWED_TOOLS,
  ];
}

/** Claude's JSON answer as a result: the reply, or what went wrong. */
export function readClaudeOutput(stdout: string, code: number | null, stderr: string): OrderResult {
  const line = stdout.trim().split(/\r?\n/).reverse().find((l) => l.trim().startsWith('{'));
  if (line) {
    try {
      const r = JSON.parse(line) as { is_error?: boolean; subtype?: string; result?: string };
      const reply = (r.result ?? '').trim();
      const ok = r.is_error !== true && r.subtype === 'success';
      return { ok, reply: reply || (ok ? 'Done.' : `Claude stopped (${r.subtype ?? 'error'}).`) };
    } catch {
      // Not JSON after all: reported below.
    }
  }
  const why = (stderr.trim() || stdout.trim()).split(/\r?\n/).slice(-3).join(' ').slice(0, 400);
  return { ok: false, reply: `Claude Code ${code === null ? 'was stopped' : `ended with code ${code}`}${why ? `: ${why}` : ''}` };
}

/** Runs one order through Claude Code in the project folder. */
export function claudeRunner(exe: string, dataDir: string, timeoutMs = ORDER_TIMEOUT_MS): RunOrder {
  return (order, now) =>
    new Promise<OrderResult>((done) => {
      const instructions = join(dataDir, 'order-instructions.md');
      try {
        writeFileSync(instructions, ORDER_INSTRUCTIONS);
      } catch (error) {
        return done({ ok: false, reply: `Could not prepare the run: ${(error as Error).message}` });
      }
      const args = claudeArgs(instructions);
      // npm's claude.cmd needs a shell; the order goes in on stdin, so nothing it says reaches one.
      const shell = /\.(cmd|bat)$/i.test(exe);
      const child = spawn(shell ? `"${exe}"` : exe, shell ? args.map((a) => `"${a}"`) : args, { cwd: PROJECT_DIR, shell, windowsHide: true });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (b: Buffer) => (stdout += b.toString('utf8')));
      child.stderr.on('data', (b: Buffer) => (stderr += b.toString('utf8')));
      const timer = setTimeout(() => {
        stderr += `\nStopped after ${Math.round(timeoutMs / 60_000)} minutes.`;
        child.kill();
      }, timeoutMs);
      child.on('error', (error) => {
        clearTimeout(timer);
        done({ ok: false, reply: `Could not start Claude Code (${exe}): ${error.message}` });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        done(readClaudeOutput(stdout, code, stderr));
      });
      child.stdin.end(orderPrompt(order, now), 'utf8');
    });
}

type Fetch = Parameters<typeof convexMutation>[3];

/** Takes waiting orders one at a time and runs each; how many were run. */
export async function takeOrders(target: GymTarget, run: RunOrder, options: { fetch?: Fetch; now?: () => number; limit?: number; enabled?: () => boolean } = {}): Promise<{ ran: number; failed: number }> {
  const now = options.now ?? Date.now;
  let ran = 0;
  let failed = 0;
  while (ran < (options.limit ?? 20) && (options.enabled?.() ?? true)) {
    const order = (await convexMutation(target, 'orders:next', {}, options.fetch)) as Order | null;
    if (!order) break;
    let result: OrderResult;
    try {
      result = options.enabled?.() === false ? { ok: false, reply: 'Orders are off on this PC.' } : await run(order, now());
    } catch (error) {
      result = { ok: false, reply: `Failed: ${(error as Error).message}` };
    }
    await convexMutation(target, 'orders:finish', { id: order.id, ok: result.ok, reply: result.reply }, options.fetch);
    ran++;
    if (!result.ok) failed++;
  }
  return { ran, failed };
}

/**
 * Orders as رقيب takes them: in the background, one batch at a time, quietly off until
 * gym-sync.json explicitly enables them. A problem is logged once, not every minute.
 */
export function orderTaker(dir: string, logger: Logger, deps: { run?: (exe: string) => RunOrder; take?: typeof takeOrders; find?: typeof findClaude } = {}) {
  let running = false;
  let lastProblem = '';
  const problem = (text: string, error?: unknown) => {
    if (text === lastProblem) return;
    lastProblem = text;
    logger.error(text, error);
  };
  return (why: string): Promise<void> | null => {
    if (running) return null;
    let target: GymTarget | null;
    try {
      target = loadGymTarget(dir);
    } catch {
      return null; // The gym sync reports a broken file.
    }
    if (!target) return null;
    const settings = orderSettings(dir);
    if (!settings.enabled) return null;
    running = true;
    let exe: string | null | undefined;
    const run: RunOrder = (order, now) => {
      exe ??= (deps.find ?? findClaude)(settings.claude);
      if (!exe) return Promise.resolve({ ok: false, reply: 'Claude Code isn\'t installed on the PC (or "claude" in gym-sync.json points nowhere).' });
      logger.info('Running a phone order');
      return (deps.run ?? ((e) => claudeRunner(e, dir)))(exe)(order, now);
    };
    return (deps.take ?? takeOrders)(target, run).then(
      (r) => {
        lastProblem = '';
        if (r.ran) logger.info(`Orders (${why}): ${r.ran} run${r.failed ? `, ${r.failed} failed` : ''}`);
      },
      (error: unknown) => problem(`Orders (${why}) failed`, error),
    ).finally(() => {
      running = false;
    });
  };
}

// Runs the whole service with a fake system and clock, checking what reaches the database.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { Config } from './config.ts';
import type { GamepadState } from './gamepad.ts';
import { pause, requestStop } from './control.ts';
import { Logger } from './logger.ts';
import { Journal, OPEN_FOCUS_MS } from './journal.ts';
import type { ForegroundWindow, SystemProbe } from './sampler.ts';
import type { RunningService } from './service.ts';
import { dbPath, startService } from './service.ts';
import { Store } from './store.ts';

const T0 = new Date(2026, 10, 5, 12).getTime();
const MINUTE = 60_000;

const GAME: ForegroundWindow = {
  processName: 'Hades.exe',
  exePath: 'D:\\SteamLibrary\\steamapps\\common\\Hades\\Hades.exe',
  title: 'Hades',
};
const DESKTOP: ForegroundWindow = {
  processName: 'explorer.exe',
  exePath: 'C:\\Windows\\explorer.exe',
  title: '',
};
const NEUTRAL: GamepadState = {
  buttons: 0,
  leftTrigger: 0,
  rightTrigger: 0,
  leftX: 0,
  leftY: 0,
  rightX: 0,
  rightY: 0,
};
const CONFIG: Config = {
  pollIntervalMs: 5000,
  idleThresholdMs: 2 * MINUTE,
  exclude: { apps: [], titleContains: [], domains: ['bank.com'] },
  gaming: { games: [] },
  browser: { fullUrlDomains: [] },
  api: { port: 0 },
  backup: { keep: 14 },
  reading: { apps: ['FoxitPDFReader'], idleThresholdMs: 10 * MINUTE },
};
const CHROME = (title: string): ForegroundWindow => ({
  processName: 'chrome.exe',
  exePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  title: `${title} - Google Chrome`,
});

describe('service', () => {
  let dir: string;
  let window: ForegroundWindow;
  let lastKeyboardAt: number;
  let gamepad: GamepadState | null;
  let service: RunningService | null;
  let probe: SystemProbe;

  /** Moves time in small steps: one big tick would look like a gap to the service. */
  function advance(ms: number): void {
    for (let elapsed = 0; elapsed < ms; elapsed += 200) mock.timers.tick(200);
  }

  function start(): void {
    service = startService(CONFIG, probe, new Logger({ file: join(dir, 'logs', 'test.log') }));
  }

  /** Stops the service and returns events oldest first, in minutes since the start. */
  function stored() {
    service?.stop();
    service = null;
    const store = new Store(dbPath());
    const events = store.recent(100).reverse();
    store.close();
    return events.map(({ activity, start: from, end }) => ({
      what: activity.kind === 'idle' ? 'idle' : (activity.domain ?? activity.processName),
      from: (from - T0) / MINUTE,
      to: (end - T0) / MINUTE,
    }));
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tracker-service-'));
    process.env['ACTIVITY_TRACKER_HOME'] = dir;
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    window = DESKTOP;
    lastKeyboardAt = T0;
    gamepad = null;
    service = null;
    probe = {
      isSessionLocked: () => false,
      foregroundWindow: () => window,
      idleMs: () => Date.now() - lastKeyboardAt,
      readGamepad: (slot) => (slot === 0 ? gamepad : null),
    };
  });

  afterEach(() => {
    service?.stop();
    mock.timers.reset();
    delete process.env['ACTIVITY_TRACKER_HOME'];
    rmSync(dir, { recursive: true, force: true });
  });

  it('goes idle on the desktop, backdated to the last input', () => {
    start();
    advance(5 * MINUTE);
    assert.deepEqual(stored(), [
      { what: 'explorer.exe', from: 0, to: 0 },
      { what: 'idle', from: 0, to: 5 },
    ]);
  });

  it('never goes idle while a game is in the foreground', () => {
    window = GAME;
    start();
    advance(60 * MINUTE);
    assert.deepEqual(stored(), [{ what: 'Hades.exe', from: 0, to: 60 }]);
  });

  it('keeps all game time when the game closes while the user is away', () => {
    window = GAME;
    start();
    advance(60 * MINUTE);
    window = DESKTOP;
    advance(5 * MINUTE);

    const events = stored();
    const game = events.find((event) => event.what === 'Hades.exe');
    assert.ok(game && game.to >= 60, `game event was cut short: ${JSON.stringify(events)}`);
    assert.equal(events.at(-1)?.what, 'idle');
    assert.ok((events.at(-1)?.from as number) >= 60, 'idle must not overlap the game');
    assert.equal(events.at(-1)?.to, 65);
  });

  it('stays active on the desktop while the controller is in use, then goes idle', () => {
    gamepad = NEUTRAL;
    start();
    for (let minute = 1; minute <= 10; minute++) {
      advance(MINUTE);
      gamepad = { ...NEUTRAL, buttons: minute % 2 };
    }
    advance(5 * MINUTE);

    const events = stored();
    assert.equal(events.length, 2, JSON.stringify(events));
    assert.equal(events[0]?.what, 'explorer.exe');
    assert.equal(events[1]?.what, 'idle');
    assert.ok((events[0]?.to as number) >= 9, 'time using the controller should stay active');
  });

  it('keeps tracking windows when reading a controller throws', () => {
    probe.readGamepad = () => {
      throw new Error('driver problem');
    };
    window = GAME;
    start();
    advance(MINUTE);
    assert.deepEqual(stored(), [{ what: 'Hades.exe', from: 0, to: 1 }]);
  });
});

describe('service: browser tabs', () => {
  let dir: string;
  let window: ForegroundWindow;
  let service: RunningService | null;

  const probe: SystemProbe = {
    isSessionLocked: () => false,
    foregroundWindow: () => window,
    idleMs: () => 0,
    readGamepad: () => null,
  };

  function advance(ms: number): void {
    for (let elapsed = 0; elapsed < ms; elapsed += 1000) mock.timers.tick(1000);
  }

  function stored() {
    service?.stop();
    service = null;
    const store = new Store(dbPath());
    const events = store.recent(100).reverse();
    store.close();
    return events.map(({ activity, start, end }) => ({
      domain: activity.kind === 'window' ? (activity.domain ?? null) : 'idle',
      title: activity.kind === 'window' ? activity.title : '',
      seconds: (end - start) / 1000,
    }));
  }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tracker-service-tabs-'));
    process.env['ACTIVITY_TRACKER_HOME'] = dir;
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    service = null;
  });

  function start(first: ForegroundWindow, tab: { url: string; title: string }): void {
    window = first;
    service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }));
    service.receiveTab(tab);
  }

  afterEach(() => {
    service?.stop();
    mock.timers.reset();
    delete process.env['ACTIVITY_TRACKER_HOME'];
    rmSync(dir, { recursive: true, force: true });
  });

  it('splits Chrome time by site as tabs change', () => {
    start(CHROME('YouTube'), { url: 'https://www.youtube.com/', title: 'YouTube' });
    advance(29_000);
    window = CHROME('GitHub');
    service?.receiveTab({ url: 'https://github.com/', title: 'GitHub' });
    advance(21_000);
    assert.deepEqual(stored(), [
      // The first tick runs as the service starts, before any report arrives,
      // so Chrome is only recorded from the second tick.
      { domain: 'youtube.com', title: 'YouTube - Google Chrome', seconds: 25 },
      { domain: 'github.com', title: 'GitHub - Google Chrome', seconds: 20 },
    ]);
  });

  it('leaves no trace of an excluded site, in titles or anywhere else', () => {
    start(CHROME('YouTube'), { url: 'https://youtube.com/', title: 'YouTube' });
    advance(10_000);
    window = CHROME('Accounts - My Bank');
    service?.receiveTab({ url: 'https://online.bank.com/', title: 'Accounts - My Bank' });
    advance(60_000);
    const events = stored();
    assert.deepEqual(events.map((e) => e.domain), ['youtube.com']);
    assert.ok(!JSON.stringify(events).includes('Bank'));
  });

  it('stops recording Chrome when the extension stops reporting', () => {
    start(CHROME('YouTube'), { url: 'https://youtube.com/', title: 'YouTube' });
    advance(120_000);
    const events = stored();
    assert.deepEqual(events.map((e) => e.domain), ['youtube.com']);
    assert.ok((events[0]?.seconds as number) <= 50);
  });

  it('records nothing for a private window, which Chrome titles like any other', () => {
    start(CHROME('YouTube'), { url: 'https://youtube.com/', title: 'YouTube' });
    advance(10_000);
    // The extension can't see private windows, so its last report is still YouTube.
    window = CHROME('example.net');
    advance(60_000);
    const events = stored();
    assert.deepEqual(events.map((e) => e.domain), ['youtube.com']);
    assert.ok(!JSON.stringify(events).includes('example.net'));
  });
});

describe('service: editor heartbeats', () => {
  let dir: string;
  let window: ForegroundWindow;
  let service: RunningService | null;

  const probe: SystemProbe = {
    isSessionLocked: () => false,
    foregroundWindow: () => window,
    idleMs: () => 0,
    readGamepad: () => null,
  };
  const CURSOR = (file: string): ForegroundWindow => ({
    processName: 'Cursor.exe',
    exePath: 'C:\\Users\\me\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
    title: `${file} - tracker - Cursor`,
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tracker-service-editor-'));
    process.env['ACTIVITY_TRACKER_HOME'] = dir;
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    service = null;
  });

  afterEach(() => {
    service?.stop();
    mock.timers.reset();
    delete process.env['ACTIVITY_TRACKER_HOME'];
    rmSync(dir, { recursive: true, force: true });
  });

  it('splits editor time by language as files change, keeping the project and branch', () => {
    window = CURSOR('main.ts');
    service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }));
    service.receiveEditor({ workspace: 'tracker', language: 'typescript', branch: 'main' });
    for (let i = 0; i < 29; i++) mock.timers.tick(1000);
    window = CURSOR('README.md');
    service.receiveEditor({ workspace: 'tracker', language: 'markdown', branch: 'main' });
    for (let i = 0; i < 21; i++) mock.timers.tick(1000);
    service.stop();
    service = null;

    const store = new Store(dbPath());
    const events = store.recent(10).reverse().map(({ activity, start, end }) => {
      const a = activity as { project?: string; language?: string; branch?: string };
      return { project: a.project ?? null, language: a.language ?? null, branch: a.branch ?? null, seconds: (end - start) / 1000 };
    });
    store.close();
    assert.deepEqual(events, [
      // The first tick runs before the first heartbeat, so it has no details.
      { project: null, language: null, branch: null, seconds: 5 },
      { project: 'tracker', language: 'typescript', branch: 'main', seconds: 25 },
      { project: 'tracker', language: 'markdown', branch: 'main', seconds: 20 },
    ]);
  });

  it('writes api.json so the editor extension can find the tracker', async () => {
    window = CURSOR('main.ts');
    mock.timers.reset(); // Real timers, so the server can start listening.
    service = startService(
      { ...CONFIG, api: { port: 0 } },
      probe,
      new Logger({ file: join(dir, 'test.log') }),
      { apiToken: 'd'.repeat(64), tokenFile: 'C:\\somewhere\\api-token.txt' },
    );
    const file = join(dir, 'api.json');
    for (let i = 0; i < 50 && !existsSync(file); i++) await new Promise((r) => setTimeout(r, 20));
    const written = JSON.parse(readFileSync(file, 'utf8')) as { port: number; tokenFile: string };
    assert.ok(written.port > 0);
    assert.equal(written.tokenFile, 'C:\\somewhere\\api-token.txt');
  });
});

describe('service: welcome back', () => {
  let dir: string;
  let service: RunningService | null = null;
  let locked = false;
  let lastInputAt = T0;
  const probe: SystemProbe = {
    isSessionLocked: () => locked,
    foregroundWindow: () => DESKTOP,
    idleMs: () => Date.now() - lastInputAt,
    readGamepad: () => null,
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tracker-service-back-'));
    process.env['ACTIVITY_TRACKER_HOME'] = dir;
    locked = false;
    lastInputAt = T0;
  });

  afterEach(() => {
    service?.stop();
    service = null;
    mock.timers.reset();
    delete process.env['ACTIVITY_TRACKER_HOME'];
    rmSync(dir, { recursive: true, force: true });
  });

  it('delivers scheduled reminders during focus and groups routine prompts at the end', () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const journal = new Journal(dbPath());
    try {
      journal.set('settings', { morning: { enabled: true, from: '11:00', until: '13:00' } });
      journal.addReminder('Appointment', { type: 'at', times: ['12:01'], days: [new Date(T0).getDay()] });
      const task = journal.addTask('2026-11-05', 'Draft');
      journal.startFocus(task.id, 2);
      const opened: string[] = [];
      const messages: string[] = [];
      const lines: string[] = [];
      service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }), {
        openWindow: (url) => opened.push(url),
        notifier: { show: async (toast) => { messages.push(toast.title); lines.push(...toast.lines); } },
      });
      for (let i = 0; i < 65; i++) mock.timers.tick(1000);
      assert.deepEqual(opened, []);
      assert.deepEqual(messages, ['Appointment']);
      for (let i = 0; i < 65; i++) mock.timers.tick(1000);
      assert.deepEqual(messages, ['Appointment', 'Focus session finished']);
      assert.match(lines.at(-1) ?? '', /morning/);
      assert.equal(journal.tasks(task.day)[0]?.doneAt, null);
    } finally {
      journal.close();
    }
  });

  it('keeps prompts held back during focus across a restart', () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const journal = new Journal(dbPath());
    try {
      journal.set('settings', { evening: { enabled: true, at: '12:00', lateAfter: '23:00' } });
      const session = journal.startFocus(journal.addTask('2026-11-05', 'Draft').id, 60);
      const lines: string[] = [];
      const run = () => {
        service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }), {
          notifier: { show: async (toast) => { lines.push(...toast.lines); } },
        });
        for (let i = 0; i < 15; i++) mock.timers.tick(1000);
      };
      run();
      assert.equal(journal.get('state.eveningShown'), '2026-11-05');
      service?.stop();
      run();
      assert.deepEqual(lines, []);
      service?.stop();
      // Ended while the recorder was off.
      journal.stopFocus(session?.id ?? '');
      run();
      assert.deepEqual(lines, ['Ready to review · evening log']);
      service?.stop();
      run();
      assert.equal(lines.length, 1);
    } finally { journal.close(); }
  });

  it('offers yesterday’s evening log after a night off, and drops older prompts', () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const journal = new Journal(dbPath());
    try {
      journal.set('settings', { morning: { enabled: false }, evening: { enabled: false } });
      const lines: string[] = [];
      const run = (evening: string) => {
        journal.set('state.focusHeld', { pages: { morning: '2026-11-04', evening }, breaks: [], expires: T0 - 20 * 60 * MINUTE, open: false });
        service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }), {
          notifier: { show: async (toast) => { lines.push(...toast.lines); } },
        });
        for (let i = 0; i < 10; i++) mock.timers.tick(1000);
        service.stop();
      };
      run('2026-11-03');
      assert.deepEqual(lines, []);
      run('2026-11-04');
      assert.deepEqual(lines, ['Ready to review · yesterday’s evening log']);
    } finally { journal.close(); }
  });

  it('ends a forgotten open-ended session and gives back the prompts it held', () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const journal = new Journal(dbPath());
    try {
      journal.set('settings', { evening: { enabled: true, at: '12:00', lateAfter: '23:00' } });
      journal.startFocus(journal.addTask('2026-11-05', 'Draft').id, null, T0 - OPEN_FOCUS_MS + MINUTE);
      const lines: string[] = [];
      service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }), {
        notifier: { show: async (toast) => { lines.push(...toast.lines); } },
      });
      for (let i = 0; i < 55; i++) mock.timers.tick(1000);
      assert.deepEqual(lines, []);
      for (let i = 0; i < 15; i++) mock.timers.tick(1000);
      assert.deepEqual(lines, ['Ready to review · evening log']);
    } finally { journal.close(); }
  });

  it('rechecks deferred gaps when focus ends so a private break never prompts again', () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const journal = new Journal(dbPath());
    try {
      const task = journal.addTask('2026-11-05', 'Draft');
      journal.startFocus(task.id, 30);
      const lines: string[] = [];
      service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }), {
        notifier: { show: async (toast) => { lines.push(...toast.lines); } },
      });
      const advance = (seconds: number) => {
        for (let i = 0; i < seconds; i++) mock.timers.tick(1000);
      };
      advance(10);
      locked = true;
      advance(20 * 60);
      locked = false;
      lastInputAt = Date.now();
      advance(10);
      journal.markPrivate(T0, lastInputAt);
      advance(10 * 60);
      assert.ok(lines.length);
      assert.doesNotMatch(lines.join(' '), /unlogged time/);
    } finally { journal.close(); }
  });

  it('resumes break prompts after the quiet hour without muting scheduled reminders', async () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const journal = new Journal(dbPath());
    try {
      journal.set('settings', { back: { mode: 'toast' } });
      journal.set('state.breakPauseUntil', T0 + 60 * MINUTE);
      journal.addReminder('Appointment', { type: 'at', times: ['12:01'], days: [new Date(T0).getDay()] });
      const messages: string[] = [];
      service = startService({ ...CONFIG, api: { port: 0 } }, probe, new Logger({ file: join(dir, 'test.log') }), {
        apiToken: 'e'.repeat(64), tokenFile: join(dir, 'token.txt'),
        notifier: { show: async toast => { messages.push(toast.title); } },
      });
      for (let i = 0; i < 50 && !existsSync(join(dir, 'api.json')); i++) await new Promise(r => setTimeout(r, 20));
      const advance = (seconds: number) => {
        for (let i = 0; i < seconds; i++) mock.timers.tick(1000);
      };
      const takeBreak = () => {
        locked = true;
        advance(31 * 60);
        locked = false;
        lastInputAt = Date.now();
        advance(10);
      };
      advance(65);
      takeBreak();
      assert.deepEqual(messages, ['Appointment']);
      takeBreak();
      assert.deepEqual(messages, ['Appointment', 'Welcome back']);
    } finally { journal.close(); }
  });

  it('shows only the remaining time in a return notification after a partially private break', async () => {
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const journal = new Journal(dbPath());
    try {
      journal.set('settings', { back: { mode: 'toast' } });
      const lines: string[] = [];
      service = startService({ ...CONFIG, api: { port: 0 } }, probe, new Logger({ file: join(dir, 'test.log') }), {
        apiToken: 'e'.repeat(64),
        tokenFile: join(dir, 'token.txt'),
        notifier: { show: async (toast) => { if (toast.title === 'Welcome back') lines.push(...toast.lines); } },
      });
      for (let i = 0; i < 50 && !existsSync(join(dir, 'api.json')); i++) await new Promise((r) => setTimeout(r, 20));
      for (let i = 0; i < 10; i++) mock.timers.tick(1000);
      locked = true;
      for (let i = 0; i < 40 * 60; i++) mock.timers.tick(1000);
      journal.markPrivate(T0, T0 + 20 * MINUTE);
      locked = false;
      lastInputAt = Date.now();
      for (let i = 0; i < 5; i++) mock.timers.tick(1000);
      assert.match(lines[0] ?? '', /12:20–12:40/);
      assert.doesNotMatch(lines.join(' '), /12:00/);
    } finally { journal.close(); }
  });

  it('opens the small window asking about the time away, once you unlock after a gap', async () => {
    // Real timeouts let the API start listening; the clock and ticks are mocked.
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    const opened: { url: string; size: readonly [number, number] | undefined }[] = [];
    service = startService({ ...CONFIG, api: { port: 0 } }, probe, new Logger({ file: join(dir, 'test.log') }), {
      apiToken: 'e'.repeat(64),
      tokenFile: join(dir, 'token.txt'),
      openWindow: (url, size) => opened.push({ url, size }),
    });
    for (let i = 0; i < 50 && !existsSync(join(dir, 'api.json')); i++) await new Promise((r) => setTimeout(r, 20));
    const advance = (ms: number) => {
      for (let elapsed = 0; elapsed < ms; elapsed += 1000) mock.timers.tick(1000);
    };

    advance(10_000);
    lastInputAt = Date.now();
    advance(5000);
    const leftAt = lastInputAt;
    locked = true;
    advance(25 * MINUTE);
    assert.equal(opened.length, 0, 'nothing while locked');

    locked = false;
    lastInputAt = Date.now();
    advance(5000);
    assert.equal(opened.length, 1);
    const url = new URL(opened[0]!.url);
    assert.equal(url.searchParams.get('go'), 'back');
    assert.equal(url.searchParams.get('away'), `${leftAt}-${lastInputAt}`);
    assert.deepEqual(opened[0]!.size, [560, 720]);

    // The next absence has 10 minutes left after marking time private from a phone.
    locked = true;
    advance(25 * MINUTE);
    const journal = new Journal(dbPath());
    try { journal.markPrivate(lastInputAt, Date.now() - 10 * MINUTE); } finally { journal.close(); }
    locked = false;
    lastInputAt = Date.now();
    advance(5000);
    assert.equal(opened.length, 1, 'no follow-up for less than the configured minimum');

    // A short break afterwards doesn't ask again.
    locked = true;
    advance(5 * MINUTE);
    locked = false;
    lastInputAt = Date.now();
    advance(5000);
    assert.equal(opened.length, 1);
  });
});

describe('service: pause and stop', () => {
  let dir: string;
  let service: RunningService | null;
  const probe: SystemProbe = {
    isSessionLocked: () => false,
    foregroundWindow: () => DESKTOP,
    idleMs: () => 0,
    readGamepad: () => null,
  };

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'tracker-service-control-'));
    process.env['ACTIVITY_TRACKER_HOME'] = dir;
    mock.timers.enable({ apis: ['setInterval', 'Date'], now: T0 });
    service = null;
  });

  afterEach(() => {
    service?.stop();
    mock.timers.reset();
    delete process.env['ACTIVITY_TRACKER_HOME'];
    rmSync(dir, { recursive: true, force: true });
  });

  const advance = (ms: number) => {
    for (let elapsed = 0; elapsed < ms; elapsed += 1000) mock.timers.tick(1000);
  };

  it('records nothing while paused, and carries on afterwards', () => {
    service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }));
    advance(60_000);
    pause(dir, Date.now() + 10 * MINUTE);
    advance(10 * MINUTE + 30_000);
    service.stop();
    service = null;

    const store = new Store(dbPath());
    const events = store.recent(10).reverse().map((e) => [(e.start - T0) / 1000, (e.end - T0) / 1000]);
    store.close();
    // Recording stops at the pause and starts fresh after it, with nothing in between.
    assert.deepEqual(events, [[0, 60], [660, 690]]);
    const log = readFileSync(join(dir, 'test.log'), 'utf8');
    assert.match(log, /Paused until/);
    assert.match(log, /Resumed/);
  });

  it('calls back when a stop is requested', () => {
    let stopped = 0;
    service = startService(CONFIG, probe, new Logger({ file: join(dir, 'test.log') }), { onStopRequested: () => stopped++ });
    advance(10_000);
    requestStop(dir);
    advance(5000);
    assert.equal(stopped, 1);
  });
});

// The polling loop: sample, merge, persist.
//
// Every tick commits to disk, so a crash, power cut, or forced shutdown loses at
// most one interval and leaves nothing to repair. Sleep and shutdown need no
// special events: they show up as a gap between ticks, which the merger won't
// bridge. Locked sessions record nothing at all.
import { writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import type { EditorHeartbeat, TabReport } from './api.ts';
import type { AudibleTab, ProcessInfo } from './audio.ts';
import { AudioRecorder, audioSources, LoudnessMemory, SpanRecorder } from './audio.ts';
import type { ScreenSource, ScreenWindow } from './screens.ts';
import { rememberVisibleTabs, screenSources } from './screens.ts';
import { createApi, listen } from './api.ts';
import { backupFolder, backUp } from './backup.ts';
import { gymSyncer, pushToGym } from './gymSync.ts';
import { ORDER_POLL_MS, orderTaker, takeOrders } from './orders.ts';
import { FITBIT_SYNC_EVERY_MS, fitbitSyncer, syncGoogleHealth } from './googleHealth.ts';
import { privacyControls } from './privacy.ts';
import type { BrowserTab } from './browser.ts';
import { domainOf, rememberTab } from './browser.ts';
import type { Config } from './config.ts';
import { dataDir, loadOrCreateToken, RIDES_KEY_FILE } from './config.ts';
import { pausedUntil, takeStopRequest } from './control.ts';
import type { EditorReport } from './editor.ts';
import { rememberEditorReport } from './editor.ts';
import { GamepadMonitor } from './gamepad.ts';
import type { Logger } from './logger.ts';
import { EventMerger } from './merger.ts';
import type { SystemProbe } from './sampler.ts';
import { sample } from './sampler.ts';
import { Store } from './store.ts';
import { reminderToast, testReminder } from './reminderToast.ts';
export { reminderToast } from './reminderToast.ts';
import { Journal } from './journal.ts';
import type { Page } from './launch.ts';
import { BACK_WINDOW_SIZE, loginUrl } from './launch.ts';
import type { Notifier, Toast } from './notify.ts';
import type { BackMode, ReturnState } from './planner.ts';
import type { PlanComparison } from './dayPlan.ts';
import { dayKey, detectReturn, dueSlot, eveningDue, morningDue, projectReminderDue } from './planner.ts';
import type { ProjectOverview } from './projects.ts';
import { unanswered } from './projects.ts';
import { complement, type Interval } from './report/index.ts';
import type { PhoneAccess } from './phone.ts';
import { createPhoneAccess } from './phone.ts';
import { recordRides } from './rides.ts';
import { buildDay, createUi, readSettings, readState } from './ui.ts';

/** Ticks can run late under load, so only a clearly longer silence is a gap. */
const GAP_TOLERANCE_INTERVALS = 3;
/** Much faster than the main tick, or a quick button tap would fall between readings. */
const GAMEPAD_POLL_MS = 200;
/** Speech has pauses, so the audio meter is read often and remembered for a few seconds. */
const AUDIO_POLL_MS = 1000;
/** Process names and window titles are looked up again this often (a new song, a new episode). */
const PROCESS_INFO_TTL_MS = 15_000;
/** You count as at the PC for the morning page and evening log if you used it this recently. */
const PRESENT_MS = 60_000;
/** Work on the main loop taking this long is logged: it delays the next tick. */
const SLOW_MS = 2_000;

export interface ScreensProbe {
  screenWindows(): ScreenWindow[];
  screenCount(): number;
}

export interface AudioProbe {
  readSessions(): { pid: number; peak: number }[];
  processInfo(pid: number): ProcessInfo | null;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  const h = Math.floor(minutes / 60);
  return h === 0 ? `${minutes}m` : `${h}h${String(minutes % 60).padStart(2, '0')}m`;
}

/** "Anatomy exam, Side project app and 2 more". */
function names(projects: ProjectOverview[], max = 3): string {
  const shown = projects.slice(0, max).map((p) => p.name);
  if (projects.length <= max) return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : (shown[0] ?? '');
  return `${shown.join(', ')} and ${projects.length - max} more`;
}

/** The evening line about projects, or null with nothing to ask. */
export function eveningProjectsLine(projects: ProjectOverview[]): string | null {
  const open = unanswered(projects);
  if (open.length === 0) return null;
  return `What did you do on ${names(open)}?`;
}

/** The evening line about the plan: how today held up, and whether tomorrow has one yet. */
export function planLine(today: PlanComparison, tomorrowBlocks: number): string {
  const held = today.blocks.length && today.share !== null ? `Plan kept ${Math.round(today.share * 100)}% · ` : '';
  return `${held}${tomorrowBlocks ? `Tomorrow: ${tomorrowBlocks} block${tomorrowBlocks === 1 ? '' : 's'} planned` : 'Plan tomorrow before bed'}`;
}

const shiftDay = (ms: number, days: number) => {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
};

/** The daily project nudge, for days you skip the evening log. Null when every project is answered. */
export function projectReminderToast(projects: ProjectOverview[], url: string | null): Toast | null {
  const open = unanswered(projects);
  if (open.length === 0) return null;
  const targets = open.flatMap((p) => p.subtasks.filter((s) => s.todayTarget !== null && s.doneToday < s.todayTarget && (s.total !== null || s.done < 1)));
  const lines = [`What did you do today on ${names(open)}?`];
  if (targets.length) lines.push(`Planned today: ${targets.slice(0, 3).map((s) => (s.total === null ? s.title : `${s.todayTarget} ${s.unit ?? ''} ${s.title}`.replace(/ +/g, ' '))).join(' · ')}`);
  return {
    title: open.length === 1 ? 'Your project today' : 'Your projects today',
    lines,
    ...(url ? { url, actions: [{ kind: 'open' as const, label: 'Answer now', url }, { kind: 'dismiss' as const, label: 'Later' }] } : {}),
  };
}

export interface RunningService {
  /** What the API does with a browser report. Tests call it directly. */
  receiveTab(report: TabReport): void;
  /** What the API does with an editor heartbeat. */
  receiveEditor(heartbeat: EditorHeartbeat): void;
  /** What the API does with the extension's list of tabs playing sound. */
  receiveAudibleTabs(tabs: TabReport[]): void;
  /** What the API does with the extension's list of every window's active tab. */
  receiveVisibleTabs(tabs: TabReport[]): void;
  stop(): void;
}

export interface ServiceOptions {
  /** Starts the local API with this token. Without it, no port is opened. */
  apiToken?: string;
  /**
   * Where the token lives. Written with the port to api.json in the data folder,
   * so the editor extension can find the tracker without any setup.
   */
  tokenFile?: string;
  /** Called when `tracker stop` asks this process to exit. */
  onStopRequested?: () => void;
  /** Shows notifications. Without it, reminders and the evening log stay quiet. */
  notifier?: Notifier;
  /** The Done button's address is registered (reminderDone.ts), so reminders can record when it's pressed. */
  recordDone?: boolean;
  /** Opens رقيب's window at an address (the morning page, the welcome-back page). */
  openWindow?: (url: string, size?: readonly [number, number]) => void;
  /** Reads which apps are playing sound. Without it, background audio isn't recorded. */
  audio?: AudioProbe;
  /** Reads what's on top of each screen. Without it, other screens aren't recorded. */
  screens?: ScreensProbe;
  /** Makes a copy of the database each day (see backup.ts). Off unless asked for. */
  backups?: boolean;
  /** Enables nightly workout sync and daytime phone event imports. */
  gymSync?: boolean;
  /** Brings in the band's data from Google Health every half hour and when the window opens (googleHealth.ts). Off unless asked for. */
  fitbitSync?: boolean;
  /** Runs orders sent from the phone through Claude Code, checking every minute (orders.ts). Off unless asked for. */
  orders?: boolean;
}

export function dbPath(): string {
  return join(dataDir(), 'data.db');
}

/** Routine prompts held back during a focus session, each with the day it was due. */
type HeldPage = 'morning' | 'evening' | 'projects';
interface Held {
  pages: Partial<Record<HeldPage, string>>;
  breaks: Interval[];
  /** When the session last seen running stops by itself, and whether it was open-ended. */
  expires: number | null;
  open: boolean;
}
const FOCUS_HELD_KEY = 'state.focusHeld';
const noneHeld = (): Held => ({ pages: {}, breaks: [], expires: null, open: false });
const readHeld = (saved: unknown): Held => ({ ...noneHeld(), ...(saved as Partial<Held> | undefined) });

export function startService(
  config: Config,
  probe: SystemProbe,
  logger: Logger,
  options: ServiceOptions = {},
): RunningService {
  const store = new Store(dbPath());
  const maxGapMs = config.pollIntervalMs * GAP_TOLERANCE_INTERVALS;
  let merger = new EventMerger(maxGapMs, store.lastEvent());
  const journal = new Journal(dbPath());
  const audioRecorder = new AudioRecorder(journal, maxGapMs);
  const loudness = new LoudnessMemory();
  const processCache = new Map<number, { info: ProcessInfo | null; at: number }>();
  let audibleTabs: AudibleTab[] = [];
  let audioFailing = false;
  const screenRecorder = new SpanRecorder<ScreenSource>(
    (source, start, end) => journal.startScreen(source, start, end),
    (id, end) => journal.extendScreen(id, end),
    maxGapMs,
  );
  let visibleTabs: BrowserTab[] = [];
  let screensFailing = false;
  let screenCount: number | null = null;
  let plannerFailing = false;
  let apiPort: number | null = null;
  let wasLocked = false;
  let failing = false;
  let wasPausedUntil: number | null = null;
  // Coming back after a gap. The tracker not running counts as being away, from
  // your last input it recorded (idle is backdated to it).
  const lastStored = store.lastEvent();
  let returns: ReturnState = {
    lastSeenInputAt: lastStored ? (lastStored.activity.kind === 'idle' ? lastStored.start : lastStored.end) : null,
    wentAway: true,
  };

  const gamepads = new GamepadMonitor(probe.readGamepad);
  let controllers = 0;
  let gamepadsFailing = false;
  // Without this, closing a game after an hour away would backdate idle over the
  // whole hour, marking time idle while the game was in the foreground.
  let lastGameAt: number | null = null;
  let recentTabs: BrowserTab[] = [];
  let recentEditors: EditorReport[] = [];

  const receiveTab = ({ url, title }: TabReport): void => {
    recentTabs = rememberTab(recentTabs, { url, title, domain: domainOf(url), receivedAt: Date.now() });
  };

  const receiveAudibleTabs = (tabs: TabReport[]): void => {
    const at = Date.now();
    audibleTabs = tabs.map(({ url, title }) => ({ url, title, domain: domainOf(url), receivedAt: at }));
  };

  const receiveVisibleTabs = (tabs: TabReport[]): void => {
    const at = Date.now();
    visibleTabs = rememberVisibleTabs(visibleTabs, tabs.map(({ url, title }) => ({ url, title, domain: domainOf(url), receivedAt: at })));
  };

  const recordScreens = (at: number, recording: boolean): void => {
    if (!options.screens) return;
    try {
      if (!recording || !readSettings(journal).screens.enabled) {
        screenRecorder.tick(at, []);
        return;
      }
      const windows = options.screens.screenWindows();
      const count = options.screens.screenCount();
      if (count !== screenCount) {
        logger.info(`Screens: ${count}`);
        screenCount = count;
      }
      screenRecorder.tick(at, screenSources(windows, visibleTabs, at, config));
      if (screensFailing) logger.info('Screens: recovered');
      screensFailing = false;
    } catch (error) {
      // The other screens are a nice extra: trouble here must never stop window tracking.
      if (!screensFailing) logger.error('Recording other screens failed', error);
      screensFailing = true;
      screenRecorder.reset();
    }
  };

  const pollAudio = (): void => {
    if (!options.audio) return;
    try {
      if (!readSettings(journal).audio.enabled) return;
      const started = performance.now();
      const sessions = options.audio.readSessions();
      noteSlow('reading the sound meters', Math.round(performance.now() - started), Date.now());
      loudness.hear(sessions, Date.now());
      if (audioFailing) logger.info('Audio: recovered');
      audioFailing = false;
    } catch (error) {
      // Sound is a nice extra: trouble here must never stop window tracking.
      if (!audioFailing) logger.error('Audio poll failed', error);
      audioFailing = true;
    }
  };

  const playingNow = (at: number): ProcessInfo[] => {
    if (!options.audio) return [];
    const found: ProcessInfo[] = [];
    for (const pid of loudness.playing(at)) {
      let cached = processCache.get(pid);
      if (!cached || at - cached.at > PROCESS_INFO_TTL_MS) {
        cached = { info: options.audio.processInfo(pid), at };
        processCache.set(pid, cached);
      }
      if (cached.info) found.push(cached.info);
    }
    for (const [pid, entry] of processCache) if (at - entry.at > 4 * PROCESS_INFO_TTL_MS) processCache.delete(pid);
    return found;
  };

  const recordAudio = (at: number, recording: boolean): void => {
    try {
      const sources = recording && readSettings(journal).audio.enabled ? audioSources(playingNow(at), audibleTabs, at, config) : [];
      audioRecorder.tick(at, sources);
    } catch (error) {
      if (!audioFailing) logger.error('Recording audio failed', error);
      audioFailing = true;
      audioRecorder.reset();
    }
  };

  const pageUrl = (page: Page, away?: { start: number; end: number }, date?: string): string | null =>
    apiPort === null || options.apiToken === undefined ? null : loginUrl(apiPort, options.apiToken, page, date, away);

  const show = (toast: Toast, what: string): Promise<void> =>
    options.notifier
      ? options.notifier.show(toast).catch((error: unknown) => logger.error(`Could not show the ${what} notification`, error))
      : Promise.resolve();

  const sendEvening = async (at: number): Promise<void> => {
    const day = await buildDay({ journal, dbPath: dbPath(), config }, dayKey(at), at);
    const done = day.tasks.filter((t) => t.doneAt !== null).length;
    const url = pageUrl('evening');
    const weekUrl = new Date(at).getDay() === 0 ? pageUrl('week') : null;
    const projectsLine = eveningProjectsLine(journal.projectOverviews(dayKey(at), journal.neglectAfterDays(), 'active'));
    const lines = [
      `${duration(day.activeMs)} active on the PC · ${duration(day.focusMs)} focused${day.tasks.length ? ` · tasks ${done}/${day.tasks.length}` : ''}`,
      day.gaps.length ? `${day.gaps.length} gap${day.gaps.length === 1 ? '' : 's'} (${duration(day.gapMs)}) to fill in` : 'No gaps left to fill in',
      ...(projectsLine ? [projectsLine] : []),
      planLine(day.planComparison, journal.planBlocks(dayKey(shiftDay(at, 1))).length),
    ];
    await show(
      {
        title: 'Your day so far',
        lines,
        ...(url
          ? {
              url,
              actions: [
                { kind: 'open' as const, label: 'Log my day', url },
                // Sundays: the week is done, so offer its review too.
                ...(weekUrl ? [{ kind: 'open' as const, label: 'Weekly review', url: weekUrl }] : []),
                { kind: 'dismiss' as const, label: 'Later' },
              ],
            }
          : {}),
      },
      'evening',
    );
  };

  /** Preserve the 90% rule, and never ask about private time or tiny leftover gaps. */
  const promptGaps = (away: Interval, minimum: number): Interval[] => {
    const covered = [...journal.entriesBetween(away.start, away.end), ...journal.privateTimesBetween(away.start, away.end)];
    const remaining = complement(covered, away.start, away.end);
    if (remaining.reduce((sum, i) => sum + (i.end - i.start), 0) <= 0.1 * (away.end - away.start)) return [];
    return remaining.filter((i) => i.end - i.start >= minimum);
  };
  const askAboutAway = (away: Interval, mode: BackMode, minimum: number): void => {
    const gaps = promptGaps(away, minimum);
    const first = gaps[0];
    if (!first) return;
    const url = pageUrl('back', away);
    if (!url) return;
    logger.info(`Back after ${duration(away.end - away.start)}; asking by ${mode}`);
    if (mode === 'window' && options.openWindow) {
      options.openWindow(url, BACK_WINDOW_SIZE);
    } else if (options.notifier) {
      void show(
        {
          title: 'Welcome back',
          lines: [gaps.length === 1 ? `Time to review · ${clock(first.start)}–${clock(first.end)} (${duration(first.end - first.start)})`
            : `${gaps.length} gaps to review`, 'What were you doing?'],
          url,
          actions: [{ kind: 'open', label: 'Log it', url }, { kind: 'dismiss', label: 'Later' }],
        },
        'welcome-back',
      );
    }
  };

  // Never delay a reminder the user scheduled. Combine routine prompts after focus instead.
  // What waits is saved as it is held back: its day is already marked as shown, so a restart
  // would otherwise lose it.
  let held = readHeld(journal.get(FOCUS_HELD_KEY));
  let heldSaved = JSON.stringify(held);
  const saveHeld = (): void => {
    const next = JSON.stringify(held);
    if (next === heldSaved) return;
    journal.set(FOCUS_HELD_KEY, held);
    heldSaved = next;
  };
  const hold = (page: HeldPage, at: number): void => {
    held.pages[page] = dayKey(at);
    saveHeld();
  };
  /** One message for everything held back, or for a timer that ran out. */
  const finishFocus = (at: number, minimum: number, asks: boolean): void => {
    const today = dayKey(at);
    const { pages, breaks, expires, open } = held;
    // An evening log is still worth filling in the next day. The rest is about its own day only.
    const evening = pages.evening === today || pages.evening === dayKey(shiftDay(at, -1)) ? pages.evening : undefined;
    const titles = [
      ...(pages.morning === today ? ['morning'] : []),
      ...(evening ? [evening === today ? 'evening log' : 'yesterday’s evening log'] : []),
      ...(pages.projects === today ? ['projects'] : []),
      ...(asks && breaks.some((away) => dayKey(away.end) === today && promptGaps(away, minimum).length) ? ['unlogged time'] : []),
    ];
    const ranOut = expires !== null && at >= expires && dayKey(expires) === today;
    held = noneHeld();
    saveHeld();
    if (!titles.length && !ranOut) return;
    const url = pageUrl(evening ? 'evening' : pages.morning === today ? 'morning' : 'today', undefined, evening && evening !== today ? evening : undefined);
    const line = titles.length ? 'Ready to review · ' + titles.join(', ')
      : open ? 'Open-ended sessions stop after 4 hours. Your task is still open.' : 'Your timer is up. Your task is still open.';
    void show({ title: 'Focus session finished', lines: [line], ...(url ? { url } : {}) }, 'focus');
  };
  /** Reminders, the morning page, the evening log, and asking about time away. Never lets a failure reach the tracking loop. */
  const plan = (at: number, locked: boolean, lastInputAt: number, tickGap: boolean, paused: boolean): void => {
    try {
      const settings = readSettings(journal);
      const returned = detectReturn(returns, { lastInputAt, locked, tickGap }, settings.gaps.minMinutes * 60_000);
      returns = returned.state;
      // While locked, wait: a toast nobody sees is no reminder.
      if (locked) return;
      for (const reminder of journal.reminders()) {
        const slot = dueSlot(reminder, at);
        if (slot === null) continue;
        journal.markFired(reminder.id, at); // First, so a slow or failed toast never repeats.
        const key = options.recordDone && options.notifier ? journal.addReminderFire(reminder.id, slot, at) : undefined;
        void show(reminderToast(reminder, slot, at, key), 'reminder');
      }

      const state = readState(journal);
      const askOnReturn = settings.back.mode !== 'off' && !journal.breakPauseUntil(at);
      const present = at - lastInputAt < PRESENT_MS;
      const focus = journal.focusSession(at);
      if (focus) {
        held.expires = focus.expires;
        held.open = focus.ends === null;
        if (morningDue(settings, state, at, present) && options.openWindow) {
          hold('morning', at);
          journal.set('state.morningShown', dayKey(at));
        }
        if (eveningDue(settings, state, at, present) && options.notifier) {
          hold('evening', at);
          journal.set('state.eveningShown', dayKey(at));
        }
        if (projectReminderDue(settings, state, at, present) && options.notifier) {
          if (projectReminderToast(journal.projectOverviews(dayKey(at), journal.neglectAfterDays(), 'active'), null)) hold('projects', at);
          journal.set('state.projectsReminded', dayKey(at));
        }
        if (returned.away && !paused && askOnReturn) held.breaks.push({ start: returned.away.start, end: returned.away.end });
        saveHeld();
        return;
      }
      // Just after a restart the page has no address yet: wait for it, so the message can open it.
      if (apiPort !== null || options.apiToken === undefined) finishFocus(at, settings.gaps.minMinutes * 60_000, askOnReturn);
      // The morning page and the evening log ask about the gaps themselves.
      let askedAlready = false;
      if (morningDue(settings, state, at, present)) {
        askedAlready = true;
        const url = pageUrl('morning');
        if (url && options.openWindow) {
          journal.set('state.morningShown', dayKey(at));
          logger.info('Opening the morning page');
          options.openWindow(url);
        }
      }
      if (eveningDue(settings, state, at, present) && options.notifier) {
        askedAlready = true;
        journal.set('state.eveningShown', dayKey(at));
        logger.info('Sending the evening log');
        sendEvening(at).catch((error: unknown) => logger.error('Could not put together the evening log', error));
      }
      if (projectReminderDue(settings, state, at, present) && options.notifier) {
        // Marked first, so a failing toast never repeats; skipped quietly when all are answered.
        journal.set('state.projectsReminded', dayKey(at));
        const toast = projectReminderToast(journal.projectOverviews(dayKey(at), journal.neglectAfterDays(), 'active'), pageUrl('evening'));
        if (toast) {
          askedAlready = true;
          logger.info('Sending the project reminder');
          void show(toast, 'projects');
        }
      }
      if (returned.away && !askedAlready && !paused && askOnReturn) {
        askAboutAway(returned.away, settings.back.mode, settings.gaps.minMinutes * 60_000);
      }
      plannerFailing = false;
    } catch (error) {
      if (!plannerFailing) logger.error('Planner failed', error);
      plannerFailing = true;
    }
  };

  const receiveEditor = (heartbeat: EditorHeartbeat): void => {
    recentEditors = rememberEditorReport(recentEditors, { ...heartbeat, receivedAt: Date.now() });
  };

  const pollGamepads = (): void => {
    try {
      gamepads.poll(Date.now());
      if (gamepads.connectedCount !== controllers) {
        controllers = gamepads.connectedCount;
        logger.info(`Controllers connected: ${controllers}`);
      }
      gamepadsFailing = false;
    } catch (error) {
      // Controller trouble must never stop window tracking.
      if (!gamepadsFailing) logger.error('Controller poll failed', error);
      gamepadsFailing = true;
    }
  };

  /** What the slowest recent work was, so a stall's log line can name its likely cause. */
  let slowest: { what: string; ms: number; at: number } | null = null;
  const noteSlow = (what: string, ms: number, at: number): void => {
    if (ms >= SLOW_MS) logger.warn(`Slow: ${what} took ${ms}ms`);
    if (!slowest || ms > slowest.ms || at - slowest.at > 60_000) slowest = { what, ms, at };
  };
  const timed = <T>(what: string, run: () => T): T => {
    const started = performance.now();
    try {
      return run();
    } finally {
      noteSlow(what, Math.round(performance.now() - started), Date.now());
    }
  };

  // The band's data, every half hour (quietly nothing until it's set up).
  const privacy = privacyControls(journal, dataDir(), options, () => failing ? 'error' : wasLocked ? 'locked' : 'recording');
  const fitbit = options.fitbitSync === true ? fitbitSyncer(dbPath(), dataDir(), logger, Date.now,
    (file, dir) => privacy.monitor('fitbit', () => syncGoogleHealth(file, dir), (r) => !r.problems.length)) : null;
  const syncFitbit = (why: string, gap?: number) => fitbit && privacy.enabled('fitbit') ? fitbit(why, gap) : null;

  // One copy of the database a day, taken on the first tick of the day.
  let backedUpDay: string | null = null;
  let backingUp = false;
  const backUpDaily = (at: number): void => {
    const day = dayKey(at);
    if (backingUp || backedUpDay === day || options.backups !== true) return;
    backingUp = true;
    backUp(dbPath(), backupFolder(config), day, config.backup.keep).then(
      (file) => {
        backedUpDay = day;
        if (file) logger.info(`Backed up the database to ${file}`);
      },
      (error: unknown) => {
        backedUpDay = day; // Try again tomorrow (or after a restart), not every tick.
        logger.error('Could not back up the database', error);
      },
    ).finally(() => {
      backingUp = false;
    });
  };

  const readAwake = (): number | undefined => {
    try {
      const value = probe.awakeMs?.();
      return value !== undefined && Number.isFinite(value) ? value : undefined;
    } catch {
      return undefined;
    }
  };

  const tick = (): void => {
    try {
      const at = Date.now();
      if (options.onStopRequested && takeStopRequest(dataDir())) {
        logger.info('Stop requested');
        options.onStopRequested();
        return;
      }

      // While paused, record nothing at all, exactly as for a locked screen.
      const until = pausedUntil(dataDir(), at);
      if (until !== wasPausedUntil) {
        logger.info(until === null ? 'Resumed' : `Paused until ${new Date(until).toLocaleString('en-GB')}`);
        wasPausedUntil = until;
      }

      const otherActivityAt = Math.max(gamepads.lastActivityAt ?? -Infinity, lastGameAt ?? -Infinity);
      const sampled = timed('reading the window in front', () => sample(probe, config, at, otherActivityAt, recentTabs, recentEditors));
      const { lastInputAt, locked, inGame, talking } = sampled;
      const activity = until === null ? sampled.activity : null;
      const { ops, gapMs, stallMs } = merger.tick({ at, activity, lastInputAt, awakeAt: readAwake() });
      timed('saving the tick', () => store.apply(ops));
      // A game or a call is activity the keyboard can't see; idle later isn't backdated past it.
      if (inGame || talking) lastGameAt = at;
      timed('recording sound', () => recordAudio(at, !locked && until === null));
      timed('recording other screens', () => recordScreens(at, !locked && until === null));
      timed('reminders and pages', () => plan(at, locked, lastInputAt, gapMs !== null, until !== null));
      backUpDaily(at);
      syncFitbit?.('every half hour', FITBIT_SYNC_EVERY_MS);

      if (stallMs !== undefined) {
        const cause = slowest && at - slowest.at < stallMs + 10_000 ? `; slowest recent work: ${slowest.what} (${slowest.ms}ms)` : '';
        logger.warn(`Stalled ${Math.round(stallMs / 1000)}s while the PC stayed awake; recorded across it${cause}`);
      }
      if (gapMs !== null) logger.info(`Gap of ${Math.round(gapMs / 1000)}s between ticks; not bridged`);
      if (locked !== wasLocked) logger.info(locked ? 'Session locked' : 'Session unlocked');
      if (failing) logger.info('Recovered');
      wasLocked = locked;
      failing = false;
    } catch (error) {
      // The write rolled back, so the merger is ahead of the database. Rebuild
      // from what was actually stored. Log once per outage to keep the log useful.
      if (!failing) logger.error('Tick failed', error);
      failing = true;
      try {
        merger = new EventMerger(maxGapMs, store.lastEvent());
      } catch {
        // Database still unavailable; the next tick tries again.
      }
    }
  };

  logger.info(`Started: polling every ${config.pollIntervalMs}ms, idle after ${config.idleThresholdMs}ms`);
  pollGamepads();
  tick();
  const gamepadTimer = setInterval(pollGamepads, GAMEPAD_POLL_MS);
  const audioTimer = setInterval(pollAudio, AUDIO_POLL_MS);
  const timer = setInterval(tick, config.pollIntervalMs);

  let api: Server | null = null;
  let phone: PhoneAccess | null = null;
  let gymTimer: ReturnType<typeof setInterval> | undefined;
  let orderTimer: ReturnType<typeof setInterval> | undefined;
  if (options.apiToken !== undefined) {
    // The phone listener hands its requests to the same window code; bound once both exist.
    let forPhone: ReturnType<typeof createUi> | null = null;
    phone = createPhoneAccess({
      store: journal,
      logger,
      port: config.api.port + 1,
      rides: { key: loadOrCreateToken(RIDES_KEY_FILE), record: (log) => recordRides(journal, log) },
      ui: (request, response, port) => (forPhone as ReturnType<typeof createUi>)(request, response, port),
    });
    const ui = createUi({
      phone,
      journal,
      dbPath: dbPath(),
      config,
      logger,
      token: options.apiToken,
      privacy,
      onWindowOpen: () => {
        syncGym?.('window opened');
        syncFitbit('window opened');
      },
      ...(fitbit ? { syncFitbit } : {}),
      testReminder: (reminder) => testReminder(reminder, options.notifier, logger),
      testEvening: () => sendEvening(Date.now()),
      testProjectReminder: async () => {
        const at = Date.now();
        const toast = projectReminderToast(journal.projectOverviews(dayKey(at), journal.neglectAfterDays(), 'active'), pageUrl('evening'));
        if (toast) await show(toast, 'projects');
        return toast !== null;
      },
    });
    // The window asks for /status as it loads, so that is when it has opened.
    const gym = gymSyncer(dbPath(), dataDir(), logger, Date.now,
      (file, target, syncOptions) => privacy.monitor('gym', () => pushToGym(file, target, syncOptions),
        (r) => r.fixes !== null && r.rides !== null && r.apps !== null));
    const syncGym = options.gymSync === true ? (why: string) => privacy.enabled('gym') ? gym(why) : null : null;
    syncGym?.('start');
    // Check local time after wake as well as at 23:55. Only due jobs contact Convex.
    if (syncGym) gymTimer = setInterval(() => void syncGym('timer'), 30_000);
    // Orders sent from the phone while the PC was off run as soon as it's on, then within a minute of arriving.
    const ordersEnabled = () => privacy.enabled('orders');
    const pollOrders = orderTaker(dataDir(), logger, {
      take: (target, run) => privacy.monitor('orders', () => takeOrders(target, run, { enabled: ordersEnabled }), (r) => !r.failed),
    });
    if (options.orders === true) {
      if (ordersEnabled()) void pollOrders('start');
      orderTimer = setInterval(() => { if (ordersEnabled()) void pollOrders('every minute'); }, ORDER_POLL_MS);
    }
    forPhone = ui;
    phone.start().catch((error: unknown) => logger.error('Phone access did not start', error));
    api = createApi(options.apiToken, { onTab: receiveTab, onEditor: receiveEditor, onAudibleTabs: receiveAudibleTabs, onVisibleTabs: receiveVisibleTabs, ui }, logger);
    listen(api, config.api.port).then(
      (port) => {
        logger.info(`API listening on 127.0.0.1:${port}`);
        apiPort = port;
        if (options.tokenFile !== undefined) {
          try {
            writeFileSync(join(dataDir(), 'api.json'), `${JSON.stringify({ port, tokenFile: options.tokenFile }, null, 2)}\n`);
          } catch (error) {
            logger.error('Could not write api.json for the editor extension', error);
          }
        }
      },
      // Tracking windows matters more than the API, so carry on without it.
      (error: unknown) => logger.error(`API could not use port ${config.api.port}; continuing without it`, error),
    );
  }

  return {
    receiveTab,
    receiveEditor,
    receiveAudibleTabs,
    receiveVisibleTabs,
    stop(): void {
      phone?.stop();
      api?.close();
      api?.closeAllConnections();
      clearInterval(gamepadTimer);
      clearInterval(audioTimer);
      clearInterval(timer);
      clearInterval(gymTimer);
      clearInterval(orderTimer);
      store.close();
      journal.close();
      logger.info('Stopped');
    },
  };
}

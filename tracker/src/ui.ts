// رقيب's window: static pages under /ui, and the JSON they use under /v1/ui/.
//
// Sign-in: the window is opened at /ui/login?key=<API token>, which swaps the
// key for a cookie (HttpOnly, SameSite=Strict) and redirects to the page.
// Every /v1/ui/ request needs that cookie and an X-Raqib header. Web pages on
// other sites can't send a custom header to 127.0.0.1 without a CORS preflight,
// which this server never approves, and SameSite=Strict keeps the cookie off
// requests they start. The Host check in api.ts has already run.
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_HOST_NAMES, HttpError, readJson, send } from './api.ts';
import { addToCategories } from './categoryEdit.ts';
import { readClaudeSessions } from './claudeSessions.ts';
import type { Config } from './config.ts';
import { categoriesFile } from './config.ts';
import { parseLocalDate } from './dates.ts';
import type { PlanComparison } from './dayPlan.ts';
import { comparePlan } from './dayPlan.ts';
import type { Checkin, CheckinPart, Goal, GoalResult, Journal, Learning, PlanBlock, Reminder, Review, WeekAim } from './journal.ts';
import type { Logger } from './logger.ts';
import type { PlannerSettings, PlannerState } from './planner.ts';
import { DEFAULT_SETTINGS, dayKey, jobWindow, mergeSettings, nextSlot, parseSchedule } from './planner.ts';
import type { ProjectWeek } from './projects.ts';
import { pcTimeByProject, projectWeek } from './projects.ts';
import { EventReader } from './reader.ts';
import { exerciseRoutes } from './uiExercise.ts';
import { healthRoutes } from './uiHealth.ts';
import { heartRoutes } from './uiHeart.ts';
import type { SleepDetail } from './wearable.ts';
import { trainingRoutes } from './uiTraining.ts';
import { projectRoutes } from './uiProjects.ts';
import { proposalRoutes } from './uiProposals.ts';
import type { PhoneAccess } from './phone.ts';
import type { privacyControls } from './privacy.ts';
import { phoneRequests } from './phone.ts';
import type { Category, DayFigures, Gap, LoggedDistraction, Report, Segment, Sleep, WeekTotals } from './report/index.ts';
import {
  buildReport,
  CATEGORIES,
  findGaps,
  loadCategories,
  loggedDistraction,
  matchedWeekdays,
  measures,
  trialResults,
  mondayOf,
  nightWindow,
  observations,
  sleepFor,
  toSegments,
  weekTotals,
} from './report/index.ts';

const STATIC_DIR = fileURLToPath(new URL('../ui/', import.meta.url));
const STATIC_FILES: Record<string, string> = {
  '/ui': 'index.html',
  '/ui/': 'index.html',
  '/ui/app.js': 'app.js',
  '/ui/reminder.js': 'reminder.js',
  '/ui/bell.png': 'bell.png',
  '/ui/drop.png': 'drop.png',
  '/ui/eye.png': 'eye.png',
  '/ui/pill.png': 'pill.png',
  '/ui/stretch.png': 'stretch.png',
  '/ui/today.js': 'today.js',
  '/ui/style.css': 'style.css',
  '/ui/icon.svg': 'icon.svg',
  // The design's typefaces, bundled so the window works offline (SIL Open Font License, see ui/fonts).
  '/ui/fonts/newsreader.woff2': 'fonts/newsreader.woff2',
  '/ui/fonts/source-sans-3.woff2': 'fonts/source-sans-3.woff2',
  '/ui/fonts/noto-naskh-arabic.woff2': 'fonts/noto-naskh-arabic.woff2',
  // Browsers ask for it on their own; answering here keeps it out of the token check.
  '/favicon.ico': 'icon.svg',
};
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
const SECURITY_HEADERS = {
  'content-security-policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};
const COOKIE = 'raqib';
const PAGES = new Set(['more', 'today', 'morning', 'evening', 'back', 'week', 'proposed', 'projects', 'health', 'reminders', 'settings']);

/** Activities you might log for time away from the PC, besides the screen categories. */
export const LIFE_CATEGORIES = ['sleep', 'in bed', 'sleep routine', 'pre shower', 'shower', 'post shower', 'meal', 'exercise', 'errand', 'commute', 'social', 'rest', 'prayer', 'chores', 'study'];
const entryCategories = [...LIFE_CATEGORIES, ...CATEGORIES.filter((c) => c !== 'idle')];

export function cookieValue(token: string): string {
  return createHash('sha256').update(`raqib-ui:${token}`).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function cookies(request: IncomingMessage): Map<string, string> {
  const found = new Map<string, string>();
  for (const part of (request.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0) found.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
  }
  return found;
}

// ------------------------------------------------------------------ settings

export function readSettings(journal: Journal): PlannerSettings {
  try {
    return mergeSettings(DEFAULT_SETTINGS, journal.get('settings') ?? {});
  } catch {
    return DEFAULT_SETTINGS; // A stored value from an older version that no longer fits.
  }
}

export function readState(journal: Journal): PlannerState {
  const text = (key: string) => {
    const value = journal.get(key);
    return typeof value === 'string' ? value : null;
  };
  return { morningShown: text('state.morningShown'), eveningShown: text('state.eveningShown'), projectsReminded: text('state.projectsReminded') };
}

// ------------------------------------------------------------------ the day

export interface Uncategorised {
  /** What to add to a rule: a site ("hubspot.com") or an app ("pgAdmin4"). */
  name: string;
  kind: 'domain' | 'process';
  ms: number;
}

/** Browsers and the shell say nothing on their own: a rule for "chrome" would swallow every site. */
const TOO_BROAD = new Set(['chrome', 'msedge', 'firefox', 'brave', 'opera', 'explorer', 'unknown', 'applicationframehost', 'searchhost', 'searchapp', 'shellexperiencehost', 'startmenuexperiencehost', 'lockapp']);

/** "app-eu1.hubspot.com" → "hubspot.com"; "bbc.co.uk" stays. */
export function baseDomain(domain: string): string {
  const parts = domain.toLowerCase().split('.');
  if (parts.length <= 2 || /^\d+$/.test(parts.at(-1) as string)) return domain.toLowerCase();
  const secondLevel = parts.at(-2) as string;
  const keep = (parts.at(-1) as string).length === 2 && ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu'].includes(secondLevel) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

export function uncategorisedOf(segments: readonly Segment[]): Uncategorised[] {
  const found = new Map<string, Uncategorised>();
  for (const s of segments) {
    if (s.category !== 'other') continue;
    const item: Omit<Uncategorised, 'ms'> | null = s.domain
      ? { name: baseDomain(s.domain), kind: 'domain' }
      : s.app && !TOO_BROAD.has(s.app.toLowerCase())
        ? { name: s.app, kind: 'process' }
        : null;
    if (!item) continue;
    const key = `${item.kind}:${item.name}`;
    const entry = found.get(key) ?? { ...item, ms: 0 };
    entry.ms += s.end - s.start;
    found.set(key, entry);
  }
  return [...found.values()].sort((a, b) => b.ms - a.ms);
}

export interface UiDeps {
  journal: Journal;
  dbPath: string;
  config: Config;
  logger: Logger;
  token: string;
  /** Shows a reminder right now (the Test button). */
  testReminder(reminder: Reminder): Promise<void>;
  /** Sends the evening notification right now. */
  testEvening(): Promise<void>;
  /** Sends the project reminder now; false when every project is already answered. */
  testProjectReminder?(): Promise<boolean>;
  now?: () => number;
  /** The demo profile (raqib demo): the window shows only these tabs. */
  demo?: { tabs: string[] };
  /** Host names pages may come from; 127.0.0.1 and localhost unless set (the demo has its own). */
  hostNames?: readonly string[];
  /** Opening the window from a phone on the home network (phone.ts); absent in the demo. */
  phone?: PhoneAccess;
  privacy?: ReturnType<typeof privacyControls>;
  onWindowOpen?: () => void;
  /** Brings in the band's data now (googleHealth.ts); absent when Fitbit sync is off. */
  syncFitbit?: (why: string, gapMs?: number) => Promise<void> | null;
}

export interface DayView {
  date: string;
  from: number;
  to: number;
  now: number;
  report: Report;
  activeMs: number;
  focusMs: number;
  /** On the PC plus what you logged (the phone), each moment once. */
  distractionMs: number;
  /** Only what the PC saw. */
  pcDistractionMs: number;
  /** Logged off the PC: phone time and other distraction you logged. */
  logged: LoggedDistraction;
  /** Sites and apps no category rule matched, most time first. */
  uncategorised: Uncategorised[];
  gaps: Gap[];
  gapMs: number;
  /** Job hours that day, from Settings; null when off or not a job day. */
  job: { start: number; end: number } | null;
  tasks: ReturnType<Journal['tasks']>;
  goals: Goal[];
  /** The day's planned blocks, and how the day measured up to them so far. */
  plan: PlanBlock[];
  planChanges: ReturnType<Journal['planChanges']>;
  experiment: ReturnType<Journal['experiment']>;
  planComparison: PlanComparison;
  /** Morning and evening, whichever you've done. */
  checkins: Checkin[];
  /** What you wrote that you learned that day. */
  learned: Learning | null;
  sleep: Sleep;
  /** The band's night you woke from that day, stage by stage, if it has one. */
  bandSleep: SleepDetail | null;
  /** Focused time in each hour of the day, 0 to 23. */
  focusByHour: number[];
  focus: string[];
  distraction: string[];
  entryCategories: string[];
}

/** The night itself among the band's sleeps that day: the one it marks as main, else the longest. */
const mainSleep = (sleeps: SleepDetail[]): SleepDetail | null =>
  sleeps.find((s) => s.main) ?? sleeps.toSorted((a, b) => b.end - b.start - (a.end - a.start))[0] ?? null;

export async function buildDay(
  deps: Pick<UiDeps, 'journal' | 'dbPath' | 'config'>,
  date: string,
  now: number,
  { claude = true }: { claude?: boolean } = {},
): Promise<DayView> {
  const from = parseLocalDate(date);
  if (from === null) throw new HttpError(400, 'date must look like 2026-11-05');
  const to = new Date(from).setDate(new Date(from).getDate() + 1);
  const until = Math.min(to, now);
  const night = nightWindow(from);

  const reader = new EventReader(deps.dbPath);
  const [events, nightEvents] = (() => {
    try {
      return [reader.eventsBetween(from, to), reader.eventsBetween(night.start, night.end)];
    } finally {
      reader.close();
    }
  })();
  const categories = loadCategories(categoriesFile());
  const games = deps.config.gaming.games;
  const audio = deps.journal.audioBetween(from, to);
  const screens = deps.journal.screensBetween(from, to);
  const entries = deps.journal.entriesBetween(from, to);
  // Claude's logs only name Claude blocks; the day works without them.
  const claudeSessions = claude ? await readClaudeSessions(undefined, from).then((r) => r.sessions, () => []) : [];

  const report = buildReport({ kind: 'day', from, to, events, claudeSessions, categories, games, audio, screens, entries });
  const settings = readSettings(deps.journal);
  const segments = toSegments(events, categories, games);
  // Private intervals only suppress gap questions. They never become entries,
  // contribute to logged time, or change activity and plan comparisons.
  const gaps = until > from ? findGaps(segments, [...entries, ...deps.journal.privateTimesBetween(from, until)],
    from, until, settings.gaps.minMinutes * 60_000) : [];
  const sumOf = (list: string[]) => report.totals.filter((t) => list.includes(t.category)).reduce((s, t) => s + t.ms, 0);
  const logged = loggedDistraction(entries, segments, categories.distraction, from, to);

  const plan = deps.journal.planBlocks(date);
  const nightActive = toSegments(nightEvents, categories, games).filter((s) => s.category !== 'idle');
  const sleep = sleepFor(from, deps.journal.entriesBetween(night.start, to), nightActive, now);

  const focusByHour = Array.from({ length: 24 }, () => 0);
  for (const s of segments) {
    if (!categories.focus.includes(s.category)) continue;
    for (let t = s.start; t < s.end; ) {
      const d = new Date(t);
      const hourEnd = new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours() + 1).getTime();
      const end = Math.min(hourEnd, s.end);
      focusByHour[d.getHours()] = (focusByHour[d.getHours()] ?? 0) + (end - t);
      t = end;
    }
  }

  return {
    date,
    from,
    to,
    now,
    report,
    activeMs: report.trackedMs - report.idleMs,
    focusMs: sumOf(categories.focus),
    distractionMs: sumOf(categories.distraction) + logged.ms,
    pcDistractionMs: sumOf(categories.distraction),
    logged,
    uncategorised: uncategorisedOf(segments),
    gaps,
    gapMs: gaps.reduce((s, g) => s + g.ms, 0),
    job: jobWindow(settings, from),
    tasks: deps.journal.tasks(date),
    goals: deps.journal.goals(date),
    plan,
    planComparison: comparePlan(plan, segments, entries, now, categories.focus),
    planChanges: deps.journal.planChanges(date),
    experiment: deps.journal.experiment(mondayOf(date)),
    checkins: deps.journal.checkins(date),
    learned: deps.journal.learning(date),
    sleep,
    bandSleep: mainSleep(deps.journal.wearable.sleepDetails(date, date)),
    focusByHour,
    focus: categories.focus,
    distraction: categories.distraction,
    entryCategories,
  };
}

/** Active PC time per project on a day, from each project's match words. */
export function pcTimeOn(deps: Pick<UiDeps, 'journal' | 'dbPath'>, date: string): Map<number, number> {
  const from = parseLocalDate(date);
  if (from === null) return new Map();
  const to = new Date(from).setDate(new Date(from).getDate() + 1);
  const projects = deps.journal.projects();
  if (!projects.some((p) => p.match.length)) return new Map();
  const reader = new EventReader(deps.dbPath);
  try {
    return pcTimeByProject(reader.eventsBetween(from, to), projects, from, to);
  } finally {
    reader.close();
  }
}

// ------------------------------------------------------------------ the week

const averageOf = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};

export function figuresOf(view: DayView): DayFigures {
  return {
    date: view.date,
    past: view.from <= view.now,
    activeMs: view.activeMs,
    focusMs: view.focusMs,
    distractionMs: view.distractionMs,
    phoneMs: view.logged.phoneMs,
    sleep: view.sleep,
    mood: averageOf(view.checkins.map((c) => c.mood)),
    energy: averageOf(view.checkins.map((c) => c.energy)),
    tasksDone: view.tasks.filter((t) => t.doneAt !== null).length,
    tasksTotal: view.tasks.length,
    goalsMet: view.goals.filter((g) => g.result === 'met').length,
    goalsPartly: view.goals.filter((g) => g.result === 'partly').length,
    goalsTotal: view.goals.length,
    gapMs: view.gapMs,
    focusByHour: view.focusByHour,
  };
}

const addDays = (date: string, days: number) => {
  const d = new Date(parseLocalDate(date) as number);
  d.setDate(d.getDate() + days);
  return dayKey(d.getTime());
};

export interface WeekView {
  /** Monday and Sunday. */
  start: string;
  end: string;
  now: number;
  days: DayFigures[];
  totals: WeekTotals;
  /** The week before, for comparison. */
  previous: WeekTotals;
  matched: ReturnType<typeof matchedWeekdays>;
  experiment: ReturnType<Journal['experiment']>;
  upcoming: ReturnType<Journal['experiment']>;
  results: ReturnType<typeof trialResults> | null;
  observations: string[];
  categories: { category: string; ms: number }[];
  /** Sites, apps, and games in distraction categories, most time first. */
  distractions: { name: string; ms: number }[];
  review: Review | null;
  /** What you learned on each day of the week that you wrote something. */
  learned: Learning[];
  /** The aims you took for the week from a proposed plan. */
  aims: WeekAim[];
  focus: string[];
  distraction: string[];
  /** What each project did that week: running ones, and finished ones that moved. */
  projects: ProjectWeek[];
  /** Sites and apps no rule matched this week, to sort into a category. */
  uncategorised: Uncategorised[];
  /** Categories you can pick for them. */
  screenCategories: string[];
}

/** Projects over one week, as they stood at its end (or today, for this week). */
export function weekProjects(journal: Journal, monday: string, now: number): ProjectWeek[] {
  const sunday = addDays(monday, 6);
  const today = dayKey(now);
  const asOf = sunday < today ? sunday : today;
  if (asOf < monday) return [];
  const progress = journal.progressBetween(monday, sunday);
  const days = journal.projectDaysBetween(monday, sunday);
  const targets = journal.targetsBetween(monday, sunday);
  return journal
    .projectOverviews(asOf, journal.neglectAfterDays())
    .filter((p) => dayKey(p.createdAt) <= sunday)
    .map((p) => projectWeek(p, progress, days, targets, monday, sunday, asOf))
    .filter((w) => w.status !== 'done' || w.moved.length > 0);
}

async function weekDays(deps: Pick<UiDeps, 'journal' | 'dbPath' | 'config'>, monday: string, now: number) {
  const views: DayView[] = [];
  // One at a time: each opens its own reader.
  for (let i = 0; i < 7; i++) views.push(await buildDay(deps, addDays(monday, i), now, { claude: false }));
  return { views, starts: views.map((v) => v.from) };
}

export async function buildWeek(deps: Pick<UiDeps, 'journal' | 'dbPath' | 'config'>, date: string, now: number): Promise<WeekView> {
  if (parseLocalDate(date) === null) throw new HttpError(400, 'date must look like 2026-11-05');
  const monday = mondayOf(date);
  const current = await weekDays(deps, monday, now);
  const before = await weekDays(deps, addDays(monday, -7), now);
  const days = current.views.map(figuresOf);
  const previousDays = before.views.map(figuresOf);
  const totals = weekTotals(days, current.starts);
  const experiment = deps.journal.experiment(monday);

  const byCategory = new Map<string, number>();
  const distractions = new Map<string, number>();
  for (const view of current.views) {
    for (const t of view.report.totals) byCategory.set(t.category, (byCategory.get(t.category) ?? 0) + t.ms);
    for (const b of view.report.timeline) {
      if (view.distraction.includes(b.category)) distractions.set(b.detail, (distractions.get(b.detail) ?? 0) + (b.end - b.start));
    }
    // What you logged off the PC, such as "Phone: Instagram/TikTok", ranks alongside.
    for (const l of view.logged.byLabel) distractions.set(l.name, (distractions.get(l.name) ?? 0) + l.ms);
  }
  const ranked = (map: Map<string, number>) => [...map].sort((a, b) => b[1] - a[1]);
  return {
    start: monday,
    end: addDays(monday, 6),
    now,
    days,
    totals,
    previous: weekTotals(previousDays, before.starts),
    matched: matchedWeekdays(days, previousDays, dayKey(now)),
    experiment,
    upcoming: deps.journal.experiment(addDays(monday, 7)),
    results: experiment ? trialResults(experiment, days, previousDays, dayKey(now)) : null,
    observations: observations(days, totals),
    categories: ranked(byCategory).map(([category, ms]) => ({ category, ms })),
    distractions: ranked(distractions).slice(0, 8).map(([name, ms]) => ({ name, ms })),
    review: deps.journal.review(monday),
    learned: deps.journal.learningsBetween(monday, addDays(monday, 6)),
    aims: deps.journal.weekAims(monday),
    focus: current.views[0]?.focus ?? [],
    distraction: current.views[0]?.distraction ?? [],
    projects: (() => {
      const list = weekProjects(deps.journal, monday, now);
      if (!deps.journal.projects().some((p) => p.match.length)) return list;
      const total = new Map<number, number>();
      for (const v of current.views) {
        if (v.from > now) break;
        for (const [id, ms] of pcTimeOn(deps, v.date)) total.set(id, (total.get(id) ?? 0) + ms);
      }
      return list.map((p) => ({ ...p, pcMs: total.get(p.id) ?? 0 }));
    })(),
    uncategorised: (() => {
      const all = new Map<string, Uncategorised>();
      for (const item of current.views.flatMap((v) => v.uncategorised)) {
        const key = `${item.kind}:${item.name}`;
        const entry = all.get(key) ?? { ...item, ms: 0 };
        entry.ms += item.ms;
        all.set(key, entry);
      }
      // A minute or two of something is noise; what's worth sorting is what adds up.
      return [...all.values()].filter((u) => u.ms >= 2 * 60_000).sort((a, b) => b.ms - a.ms).slice(0, 12);
    })(),
    screenCategories: CATEGORIES.filter((c) => c !== 'idle' && c !== 'other'),
  };
}

// ------------------------------------------------------------------ validation

function rating(value: unknown, name: string): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) throw new HttpError(400, `${name} must be 1 to 5`);
  return value;
}

function checkinPart(value: unknown): CheckinPart {
  if (value !== 'morning' && value !== 'evening') throw new HttpError(400, 'part must be morning or evening');
  return value;
}

function goalResult(value: unknown): GoalResult | null {
  if (value === null) return null;
  if (value !== 'met' && value !== 'partly' && value !== 'missed') throw new HttpError(400, 'result must be met, partly, missed, or null');
  return value;
}

/** Text that may be cleared: null or '' clears it, undefined leaves it alone. */
function clearableText(value: unknown, name: string, max: number): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
  return text(value, name, max);
}

function text(value: unknown, name: string, max = 500): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) {
    throw new HttpError(400, `${name} must be text of up to ${max} characters`);
  }
  return value.trim();
}

function optionalText(value: unknown, name: string, max = 60): string | null {
  if (value === null || value === undefined || value === '') return null;
  return text(value, name, max);
}

function time(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new HttpError(400, `${name} must be a time`);
  return value;
}

function day(value: unknown): string {
  if (typeof value !== 'string' || parseLocalDate(value) === null) throw new HttpError(400, 'day must look like 2026-11-05');
  return value;
}

function entryBody(body: unknown) {
  const raw = (body ?? {}) as Record<string, unknown>;
  const entry = {
    start: time(raw['start'], 'start'),
    end: time(raw['end'], 'end'),
    label: text(raw['label'], 'What you did', 200),
    category: optionalText(raw['category'], 'category'),
  };
  if (entry.end <= entry.start) throw new HttpError(400, 'The end must be after the start');
  if (entry.end - entry.start > 36 * 3600_000) throw new HttpError(400, 'An entry can be at most 36 hours');
  return entry;
}

/** A planned block from the window: its times must fall on its day, or run on past midnight. */
export function planBody(body: unknown, existing?: PlanBlock) {
  const raw = (body ?? {}) as Record<string, unknown>;
  const fixed = raw['fixed'] ?? existing?.fixed;
  if (fixed !== undefined && typeof fixed !== 'boolean') throw new HttpError(400, 'Fixed must be true or false');
  const blockDay = existing?.day ?? day(raw['day']);
  const block = {
    day: blockDay,
    ...(fixed === undefined ? {} : { fixed }),
    start: raw['start'] === undefined && existing ? existing.start : time(raw['start'], 'start'),
    end: raw['end'] === undefined && existing ? existing.end : time(raw['end'], 'end'),
    label: raw['label'] === undefined && existing ? existing.label : text(raw['label'], 'What you plan to do', 200),
    category: raw['category'] === undefined && existing ? existing.category : optionalText(raw['category'], 'category'),
  };
  if (block.end <= block.start) throw new HttpError(400, 'The end must be after the start');
  if (block.end - block.start > 24 * 3600_000) throw new HttpError(400, 'A block can be at most 24 hours');
  if (dayKey(block.start) !== block.day) throw new HttpError(400, `A block for ${block.day} has to start on that day`);
  return block;
}

/** The same clock time on a day `days` later, so a copied plan stays put across DST. */
export function shiftByDays(ms: number, days: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + days);
  return d.getTime();
}

function schedule(value: unknown) {
  try {
    return parseSchedule(value);
  } catch (error) {
    throw new HttpError(400, (error as Error).message);
  }
}

function reminderView(reminder: Reminder, now: number) {
  return { ...reminder, next: reminder.enabled ? nextSlot(reminder.schedule, Math.max(now, reminder.lastFiredAt ?? 0)) : null };
}

// ------------------------------------------------------------------ routes

async function serveStatic(response: ServerResponse, file: string): Promise<void> {
  const body = await readFile(join(STATIC_DIR, file));
  response.writeHead(200, { ...SECURITY_HEADERS, 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream' }).end(body);
}

function login(request: IncomingMessage, response: ServerResponse, url: URL, token: string): void {
  const key = url.searchParams.get('key') ?? '';
  if (!safeEqual(key, token)) {
    response
      .writeHead(401, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' })
      .end('This link has expired. Open رقيب again with: npm run raqib -- open');
    return;
  }
  const go = url.searchParams.get('go') ?? 'today';
  const date = url.searchParams.get('date');
  const hash = PAGES.has(go) ? go : 'today';
  const away = url.searchParams.get('away');
  const suffix =
    hash === 'back' && away && /^\d{1,15}-\d{1,15}$/.test(away) ? `/${away}` : date && parseLocalDate(date) !== null ? `/${date}` : '';
  response
    .writeHead(302, {
      ...SECURITY_HEADERS,
      'set-cookie': `${COOKIE}=${cookieValue(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000`,
      location: `/ui/#${hash}${suffix}`,
    })
    .end();
  void request;
}

function checkUiRequest(request: IncomingMessage, port: number, token: string, hostNames: readonly string[] = DEFAULT_HOST_NAMES): void {
  if (phoneRequests.has(request)) {
    // phone.ts has checked the address, the Host and the phone's own cookie.
    if (request.headers['x-raqib'] !== '1') throw new HttpError(403, 'missing X-Raqib header');
    const origin = request.headers.origin;
    if (origin !== undefined && origin !== `http://${request.headers.host}`) throw new HttpError(403, 'origin not allowed');
    return;
  }
  const cookie = cookies(request).get(COOKIE) ?? '';
  if (!safeEqual(cookie, cookieValue(token))) throw new HttpError(401, 'not signed in');
  if (request.headers['x-raqib'] !== '1') throw new HttpError(403, 'missing X-Raqib header');
  const origin = request.headers.origin;
  if (origin !== undefined && !hostNames.some((name) => origin === `http://${name}:${port}`)) {
    throw new HttpError(403, 'origin not allowed');
  }
}

function id(match: RegExpExecArray): number {
  return Number(match[1]);
}

function targetId(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new HttpError(400, 'Choose a valid target');
  return value;
}

export function createUi(deps: UiDeps) {
  const now = deps.now ?? Date.now;
  const { journal } = deps;

  return async (request: IncomingMessage, response: ServerResponse, port: number): Promise<void> => {
    const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
    const path = url.pathname;
    const method = request.method ?? 'GET';

    if (method === 'GET' && path === '/ui/login') return login(request, response, url, deps.token);
    const file = STATIC_FILES[path];
    if (method === 'GET' && file) return serveStatic(response, file);
    if (!path.startsWith('/v1/ui/')) throw new HttpError(404, 'not found');

    checkUiRequest(request, port, deps.token, deps.hostNames);
    const route = path.slice('/v1/ui'.length);
    let m: RegExpExecArray | null;

    if (method === 'GET' && route === '/day') {
      const date = url.searchParams.get('date') ?? dayKey(now());
      const view = await buildDay(deps, date, now());
      return send(response, 200, { ...view, openWorkouts: journal.openWorkouts(date),
        lastCheckin: date === dayKey(now()) ? journal.lastCheckinBefore(date) : null,
        breakPauseUntil: journal.breakPauseUntil(now()),
        privateTimes: journal.privateTimesBetween(view.from, view.to),
        quickNotes: journal.quickNotes(date, url.searchParams.get('pending') === '1' && date === dayKey(now())) });
    }
    if (method === 'GET' && route === '/status') {
      deps.onWindowOpen?.();
      return send(response, 200, { now: now(), today: dayKey(now()), settings: readSettings(journal), demo: deps.demo ?? null, onPhone: phoneRequests.has(request), taskNotes: true, taskTargets: true, dayTemplates: true, focusSessions: true, goalTasks: true, eveningCarry: true, entryCategories });
    }

    if (route === '/privacy') {
      const phone = phoneRequests.has(request);
      const controls = deps.demo ? undefined : deps.privacy;
      if (method === 'PUT') {
        if (phone || !controls) throw new HttpError(403, 'Change privacy controls on the recording PC');
        const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
        const service = body['service'];
        const minutes = body['minutes'];
        if (service === 'recording' && typeof minutes === 'number' && [0, 15, 30, 60, 120].includes(minutes)) {
          controls.pauseFor(minutes);
        } else if ((service === 'gym' || service === 'fitbit' || service === 'orders') && typeof body['enabled'] === 'boolean') {
          if (body['enabled'] && !controls.status().services.some((s) => s.name === service && s.configured)) throw new HttpError(409, 'Set up this connection on the PC first');
          controls.switchService(service, body['enabled']);
        } else throw new HttpError(400, 'Invalid privacy control');
      } else if (method !== 'GET') throw new HttpError(405, 'Unsupported method');
      const access = deps.phone?.status();
      return send(response, 200, {
        ...(controls?.status() ?? { recording: deps.demo ? 'demo' : 'unknown', until: null, services: [] }),
        editable: !!controls && !phone, phone: access?.listening ? 'On' : access?.enabled ? 'Unavailable' : 'Off',
      });
    }
    if (route === '/phone' || route.startsWith('/phone/')) {
      if (phoneRequests.has(request)) throw new HttpError(403, 'connect and remove phones on the PC');
      const phone = deps.phone;
      if (!phone) throw new HttpError(503, 'phone access is not available here');
      if (method === 'GET' && route === '/phone') return send(response, 200, phone.status());
      if (method === 'PUT' && route === '/phone') {
        const body = (await readJson(request)) as Record<string, unknown>;
        if (typeof body['enabled'] !== 'boolean') throw new HttpError(400, 'enabled must be true or false');
        return send(response, 200, await phone.setEnabled(body['enabled']));
      }
      if (method === 'POST' && route === '/phone/pair') return send(response, 200, phone.startPairing());
      if (method === 'DELETE' && (m = /^\/phone\/devices\/([0-9a-f]{12})$/.exec(route))) return send(response, phone.removeDevice(m[1] as string) ? 204 : 404);
      throw new HttpError(404, 'not found');
    }

    if (method === 'POST' && route === '/private-times') {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const start = time(body['start'], 'start');
      const end = time(body['end'], 'end');
      const at = now();
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start || end > at ||
          dayKey(start) !== dayKey(end - 1)) throw new HttpError(400, 'Choose a past interval within one day');
      const duplicate = journal.privateTimesBetween(start, end).find((item) => item.start === start && item.end === end);
      if (duplicate) return send(response, 200, duplicate);
      const view = await buildDay(deps, dayKey(start), at, { claude: false });
      const available = view.gaps.some((gap) => gap.start <= start && end <= gap.end);
      const saved = available ? journal.markPrivate(start, end) : null;
      if (!saved) throw new HttpError(409, 'That time is no longer in an open gap. Refresh the day and check the times.');
      const { replay, ...interval } = saved;
      return send(response, replay ? 200 : 201, interval);
    }
    if (method === 'DELETE' && (m = /^\/private-times\/(\d+)$/.exec(route))) {
      return send(response, journal.reopenPrivate(id(m)) ? 204 : 404);
    }
    if (method === 'POST' && route === '/entries/past') {
      const entry = entryBody(await readJson(request));
      const at = now();
      if (!Number.isSafeInteger(entry.start) || !Number.isSafeInteger(entry.end) || entry.start < 0 || entry.end > at) {
        throw new HttpError(400, 'Choose an activity that has already ended');
      }
      if (entry.category && !entryCategories.includes(entry.category)) throw new HttpError(400, 'Choose a listed category');
      const saved = journal.logPastActivity(entry, at);
      if (!saved) throw new HttpError(409, 'That time overlaps a logged activity. Check the time log or change the times.');
      return send(response, saved.created === null ? 200 : 201, { ...saved.entry, created: saved.created });
    }
    if (method === 'POST' && route === '/entries') {
      const result = journal.logEntry(entryBody(await readJson(request)), now());
      return send(response, 201, { ...result.entry, created: result.created });
    }
    if (method === 'POST' && (route === '/entries/split' || route === '/entries/split/undo')) {
      const body = (await readJson(request) ?? {}) as Record<string, unknown>;
      const parts = body['parts'];
      if (!Array.isArray(parts) || parts.length !== 2) throw new HttpError(400, 'A split requires two activities');
      const first = entryBody(parts[0]);
      const second = entryBody(parts[1]);
      if (first.end !== second.start || second.end - first.start > 36 * 3600_000) {
        throw new HttpError(400, 'Choose a single split time inside the gap');
      }
      if (route === '/entries/split/undo') {
        const a = parts[0].id;
        const b = parts[1].id;
        if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a === b) throw new HttpError(400, 'Invalid split entries');
        if (!journal.undoSplit([{ ...first, id: a }, { ...second, id: b }], time(body['created'], 'created'))) {
          throw new HttpError(409, 'A split entry changed or was removed. Check the time log before undoing.');
        }
        return send(response, 204);
      }
      const saved = journal.logSplit([first, second], now());
      if (!saved) throw new HttpError(409, 'Another entry overlaps this gap. Refresh and check your time log.');
      return send(response, saved.created === null ? 200 : 201, saved);
    }
    if (method === 'POST' && (m = /^\/entries\/(\d+)\/undo$/.exec(route))) {
      const body = (await readJson(request) ?? {}) as Record<string, unknown>;
      if (!journal.undoEntry({ ...entryBody(body), id: id(m) }, time(body['created'], 'created'))) {
        throw new HttpError(409, 'Entry changed or removed. Check logged time before making changes.');
      }
      return send(response, 204);
    }
    if ((m = /^\/entries\/(\d+)$/.exec(route))) {
      if (method === 'PUT') {
        const entry = entryBody(await readJson(request));
        if (!journal.updateEntry(id(m), entry)) throw new HttpError(404, 'no such entry');
        return send(response, 200, { id: id(m), ...entry });
      }
      if (method === 'DELETE') return send(response, journal.deleteEntry(id(m)) ? 204 : 404);
    }

    if (method === 'POST' && route === '/tasks') {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const note = clearableText(body['resumeNote'], 'Resume note', 240);
      const date = day(body['day']);
      const title = text(body['text'], 'Task', 300);
      const task = body['subtaskId'] == null ? journal.addTask(date, title, now(), note)
        : journal.addLinkedTask(date, title, now(), note ?? null, targetId(body['subtaskId']));
      if (!task) throw new HttpError(409, 'That project target is no longer available. Choose another target.');
      return send(response, 201, task);
    }
    if (method === 'PUT' && (m = /^\/tasks\/(\d+)\/target$/.exec(route))) {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const previous = body['linkId'] === null ? null : targetId(body['linkId']);
      const task = journal.linkTask(id(m), previous, body['subtaskId'] === null ? null : targetId(body['subtaskId']));
      if (!task) throw new HttpError(409, 'The task or target changed. Refresh the day and try again.');
      return send(response, 200, task);
    }
    if (method === 'POST' && (m = /^\/tasks\/(\d+)\/complete$/.exec(route))) {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const amount = body['amount'];
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0 || amount > 1_000_000) {
        throw new HttpError(400, 'Use a whole number from 0 to 1,000,000');
      }
      const task = journal.completeLinkedTask(id(m), targetId(body['linkId']), amount, body, now());
      if (!task) throw new HttpError(409, 'The task or project progress changed. Refresh the day before counting this task.');
      return send(response, 200, task);
    }
    if (method === 'GET' && route === '/tasks/targets') {
      const options = journal.projects('active').flatMap((project) => journal.subtasks(project.id)
        .filter((s) => s.done < (s.total ?? 1))
        .map((s) => ({ id: s.id, project: project.name, title: s.title, total: s.total, done: s.done, unit: s.unit })));
      return send(response, 200, options);
    }
    if (method === 'GET' && route === '/tasks/later') return send(response, 200, journal.laterTasks());
    if (method === 'POST' && (m = /^\/tasks\/(\d+)\/schedule$/.exec(route))) {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const from = day(body['from']);
      const today = dayKey(now());
      if (from > today || (from === today && body['later'] === true)) throw new HttpError(400, 'Choose an unfinished task from today or earlier');
      if (body['later'] === true) {
        if (!journal.deferTask(id(m), from)) throw new HttpError(409, 'This task is no longer available');
        return send(response, 204);
      }
      const to = day(body['to']);
      if (to < today || to <= from) throw new HttpError(400, 'Choose a later date');
      if (journal.focusSession(now())?.taskId === id(m)) throw new HttpError(409, 'End the focus session before moving this task');
      const title = body['title'] === undefined ? undefined : text(body['title'], 'Next step', 300);
      const task = journal.scheduleTask(id(m), from, to, title, now());
      if (!task) throw new HttpError(409, 'Check whether the task is already scheduled or completed');
      return send(response, 201, task);
    }
    if (method === 'POST' && route === '/tasks/carry') {
      const body = (await readJson(request)) as Record<string, unknown>;
      return send(response, 200, journal.carryOver(day(body['from']), day(body['to']), now()));
    }
    if ((m = /^\/tasks\/(\d+)$/.exec(route))) {
      if (method === 'GET') {
        const task = journal.task(id(m));
        if (!task) throw new HttpError(404, 'no such task');
        return send(response, 200, task);
      }
      if (method === 'PATCH') {
        const body = (await readJson(request)) as Record<string, unknown>;
        const change: { text?: string; done?: boolean; resumeNote?: string | null } = {};
        if (body['resumeNote'] !== undefined) change.resumeNote = clearableText(body['resumeNote'], 'Resume note', 240);
        if (body['text'] !== undefined) change.text = text(body['text'], 'Task', 300);
        if (body['done'] !== undefined) {
          if (typeof body['done'] !== 'boolean') throw new HttpError(400, 'done must be true or false');
          change.done = body['done'];
        }
        const task = journal.updateTask(id(m), change, now());
        if (!task) throw new HttpError(404, 'no such task');
        return send(response, 200, task);
      }
      if (method === 'DELETE') return send(response, journal.deleteTask(id(m)) ? 204 : 404);
    }

    if (route === '/break-pause' && (method === 'POST' || method === 'DELETE')) {
      const until = method === 'POST' ? now() + 3600000 : null;
      journal.set('state.breakPauseUntil', until);
      return send(response, 200, { until });
    }
    if (route === '/focus' && method === 'GET') return send(response, 200, { session: journal.focusSession(now()) });
    if (route === '/focus' && method === 'POST') {
      const raw = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const minutes = raw['minutes'];
      const taskId = raw['taskId'];
      if (typeof taskId !== 'number' || !Number.isSafeInteger(taskId) ||
          (minutes !== null && (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > 240))) {
        throw new HttpError(400, 'Choose a task and a duration from 1 to 240 minutes or open-ended');
      }
      const session = journal.startFocus(taskId, minutes, now());
      if (!session) throw new HttpError(409, 'Check that the task is open and no session is running');
      return send(response, 201, session);
    }
    if (method === 'DELETE' && (m = /^\/focus\/([a-f0-9]{24})$/.exec(route))) {
      return send(response, journal.stopFocus(m[1] as string) ? 204 : 404);
    }
    if (route === '/templates' && method === 'GET') return send(response, 200, journal.dayTemplates());
    if (route === '/templates' && method === 'POST') {
      const raw = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const result = journal.saveTemplate(text(raw['name'], 'Template name', 60), day(raw['day']));
      if (result.error) throw new HttpError(409, result.error);
      return send(response, 201, result);
    }
    if ((m = /^\/templates\/(\d+)$/.exec(route))) {
      if (method === 'DELETE') return send(response, journal.deleteTemplate(id(m)) ? 204 : 404);
      if (method === 'GET' || method === 'POST') {
        const date = day(url.searchParams.get('day'));
        let selected: number[] | undefined;
        if (method === 'POST') {
          const raw = ((await readJson(request)) ?? {}) as Record<string, unknown>;
          const indices = raw['selected'];
          if (!Array.isArray(indices) || !indices.length || !indices.every((i) => Number.isSafeInteger(i) && i >= 0)) throw new HttpError(400, 'Select blocks to add');
          selected = [...new Set<number>(indices)];
        }
        const preview = journal.useTemplate(id(m), date, selected, now());
        if (!preview) throw new HttpError(404, 'Template no longer exists');
        return send(response, 200, preview);
      }
    }
    if ((m = /^\/plan\/(\d+)\/adjust$/.exec(route)) && (method === 'POST' || method === 'PUT')) {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const expected = method === 'PUT' ? text(body['version'], 'Preview', 64) : undefined;
      const start = time(body['start'], 'Start');
      const tomorrow = body['tomorrow'] == null ? null : time(body['tomorrow'], 'Tomorrow');
      const result = journal.adjustPlan(id(m), start, tomorrow, now(), expected);
      if (result.error) throw new HttpError(409, result.error);
      return send(response, 200, result);
    }
    if (method === 'POST' && (m = /^\/plan-changes\/(\d+)\/undo$/.exec(route))) {
      if (!journal.undoPlanChange(id(m), now())) throw new HttpError(409, 'The plan changed or the block ended. Check the times before editing.');
      return send(response, 204);
    }
    if (method === 'GET' && route === '/plan') {
      const date = day(url.searchParams.get('date') ?? dayKey(now()));
      return send(response, 200, { day: date, blocks: journal.planBlocks(date) });
    }
    if (method === 'POST' && route === '/plan') return send(response, 201, journal.addPlanBlock(planBody(await readJson(request)), now()));
    if (method === 'POST' && route === '/plan/copy') {
      const body = (await readJson(request)) as Record<string, unknown>;
      const from = day(body['from']);
      const to = day(body['to']);
      const days = Math.round(((parseLocalDate(to) as number) - (parseLocalDate(from) as number)) / 86_400_000);
      if (days === 0) throw new HttpError(400, 'Copy a plan to a different day');
      return send(response, 200, journal.copyPlan(from, to, (ms) => shiftByDays(ms, days), now()));
    }
    if ((m = /^\/plan\/(\d+)$/.exec(route))) {
      if (method === 'PUT') {
        const existing = journal.planBlock(id(m));
        if (!existing) throw new HttpError(404, 'no such block');
        const block = planBody(await readJson(request), existing);
        const updated = journal.updatePlanBlock(id(m), block);
        if (!updated) throw new HttpError(404, 'no such block');
        return send(response, 200, updated);
      }
      if (method === 'DELETE') return send(response, journal.deletePlanBlock(id(m)) ? 204 : 404);
    }

    if (method === 'POST' && route === '/experiments') {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const dates = body['dates'];
      const metric = body['metric'];
      const week = day(body['week']);
      const today = dayKey(now());
      if (week !== mondayOf(today) && week !== addDays(mondayOf(today), 7)) throw new HttpError(400, 'Choose this week or next week');
      if (typeof metric !== 'string' || !Object.hasOwn(measures, metric)) throw new HttpError(400, 'Choose a measure');
      if (!Array.isArray(dates) || !dates.length || dates.length > 7 || new Set(dates).size !== dates.length ||
          dates.some((d) => day(d) < today || mondayOf(d) !== week)) throw new HttpError(400, 'Choose available days in that week');
      const trial = journal.scheduleExperiment(week, text(body['title'], 'Experiment', 200), metric as keyof typeof measures, dates);
      if (!trial) throw new HttpError(409, 'There is already an experiment for that week.');
      return send(response, 201, trial);
    }
    if ((m = /^\/experiments\/(\d+)$/.exec(route))) {
      if (method === 'DELETE') return send(response, journal.cancelExperiment(id(m)) ? 204 : 404);
      if (method === 'PATCH') {
        const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
        const date = day(body['date']);
        const answer = body['answer'];
        if (date > dayKey(now()) || (answer !== null && answer !== 'tried' && answer !== 'skipped')) throw new HttpError(400, 'Choose a valid result for today or earlier');
        const trial = journal.answerExperiment(mondayOf(date), id(m), date, answer);
        if (!trial) throw new HttpError(409, 'This experiment is no longer scheduled for that day.');
        return send(response, 200, trial);
      }
    }
    if (method === 'GET' && route === '/week') {
      return send(response, 200, await buildWeek(deps, url.searchParams.get('date') ?? dayKey(now()), now()));
    }

    if (method === 'POST' && route === '/quick-notes') {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const kind = body['kind'];
      if (kind !== 'idea' && kind !== 'note') throw new HttpError(400, 'Choose Idea or Note');
      const requestId = text(body['requestId'], 'Request ID', 64);
      const saved = journal.addQuickNote(kind, text(body['text'], 'Note', 2000), requestId, now());
      if (!saved) throw new HttpError(409, 'This request was already saved with different text');
      return send(response, 201, saved);
    }
    if ((m = /^\/quick-notes\/(\d+)$/.exec(route))) {
      if (method === 'PATCH') {
        const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
        if (typeof body['reviewed'] !== 'boolean') throw new HttpError(400, 'Choose a review status');
        return send(response, journal.reviewQuickNote(id(m), body['reviewed']) ? 204 : 404);
      }
      if (method === 'DELETE') return send(response, journal.deleteQuickNote(id(m)) ? 204 : 404);
    }
    if (method === 'POST' && route === '/notes/search') {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const query = text(body['query'], 'Search', 120);
      const from = body['from'] ? day(body['from']) : '0000-01-01';
      const to = body['to'] ? day(body['to']) : '9999-12-31';
      const offset = body['offset'] ?? 0;
      if (from > to) throw new HttpError(400, 'Choose an end date on or after the start date');
      if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) throw new HttpError(400, 'Invalid page');
      return send(response, 200, journal.searchNotes(query, from, to, offset));
    }
    if (method === 'PUT' && route === '/checkins') {
      const body = (await readJson(request)) as Record<string, unknown>;
      const change: { mood?: number | null; energy?: number | null; note?: string | null } = {};
      const mood = rating(body['mood'], 'mood');
      const energy = rating(body['energy'], 'energy');
      const note = clearableText(body['note'], 'Note', 10_000);
      if (mood !== undefined) change.mood = mood;
      if (energy !== undefined) change.energy = energy;
      if (note !== undefined) change.note = note;
      return send(response, 200, journal.setCheckin(day(body['day']), checkinPart(body['part']), change, now()));
    }

    if (method === 'PUT' && route === '/learned') {
      const body = (await readJson(request)) as Record<string, unknown>;
      const learned = clearableText(body['text'], 'What you learned', 10_000);
      return send(response, 200, { learned: journal.setLearning(day(body['day']), learned ?? null, now()) });
    }

    if (method === 'POST' && route === '/goals') {
      const body = (await readJson(request)) as Record<string, unknown>;
      return send(response, 201, journal.addGoal(day(body['day']), text(body['text'], 'Goal', 200), now()));
    }
    if (method === 'PUT' && (m = /^\/goals\/(\d+)\/task$/.exec(route))) {
      const body = ((await readJson(request)) ?? {}) as Record<string, unknown>;
      const expected = body['previous'];
      const choice = body['taskId'];
      const valid = (value: unknown): value is number | null => value === null || (typeof value === 'number' && Number.isSafeInteger(value) && value > 0);
      if (!valid(expected) || (choice !== 'new' && !valid(choice))) throw new HttpError(400, 'Choose a task');
      if (!journal.setGoalTask(id(m), day(body['day']), expected, choice, now())) throw new HttpError(409, 'Task or goal changed. Refresh and try again.');
      return send(response, 204);
    }
    if ((m = /^\/goals\/(\d+)$/.exec(route))) {
      if (method === 'PATCH') {
        const body = (await readJson(request)) as Record<string, unknown>;
        const change: { text?: string; result?: GoalResult | null } = {};
        if (body['text'] !== undefined) change.text = text(body['text'], 'Goal', 200);
        if (body['result'] !== undefined) change.result = goalResult(body['result']);
        const goal = journal.updateGoal(id(m), change);
        if (!goal) throw new HttpError(404, 'no such goal');
        return send(response, 200, goal);
      }
      if (method === 'DELETE') return send(response, journal.deleteGoal(id(m)) ? 204 : 404);
    }

    if ((m = /^\/reviews\/(\d{4}-\d{2}-\d{2})$/.exec(route)) && method === 'PUT') {
      const week = day(m[1]);
      if (mondayOf(week) !== week) throw new HttpError(400, 'a review is for a week, named by its Monday');
      const body = (await readJson(request)) as Record<string, unknown>;
      const change: { wentWell?: string | null; toChange?: string | null } = {};
      const wentWell = clearableText(body['wentWell'], 'What went well', 2000);
      const toChange = clearableText(body['toChange'], 'What to change', 2000);
      if (wentWell !== undefined) change.wentWell = wentWell;
      if (toChange !== undefined) change.toChange = toChange;
      return send(response, 200, journal.setReview(week, change, now()));
    }

    if (method === 'GET' && route === '/reminders') {
      const from = parseLocalDate(dayKey(now())) as number;
      const fires = journal.reminderFires(from, shiftByDays(from, 1));
      return send(response, 200, journal.reminders().map((r) => ({ ...reminderView(r, now()), today: fires.filter((f) => f.reminderId === r.id) })));
    }
    if (method === 'POST' && route === '/reminders') {
      const body = (await readJson(request)) as Record<string, unknown>;
      const reminder = journal.addReminder(text(body['text'], 'Reminder', 200), schedule(body['schedule']), body['enabled'] !== false, now());
      return send(response, 201, reminderView(reminder, now()));
    }
    if ((m = /^\/reminders\/(\d+)\/test$/.exec(route)) && method === 'POST') {
      const reminder = journal.reminder(id(m));
      if (!reminder) throw new HttpError(404, 'no such reminder');
      await deps.testReminder(reminder);
      return send(response, 204);
    }
    if ((m = /^\/reminders\/(\d+)$/.exec(route))) {
      if (method === 'PATCH') {
        const body = (await readJson(request)) as Record<string, unknown>;
        const change: { text?: string; schedule?: ReturnType<typeof parseSchedule>; enabled?: boolean } = {};
        if (body['text'] !== undefined) change.text = text(body['text'], 'Reminder', 200);
        if (body['schedule'] !== undefined) change.schedule = schedule(body['schedule']);
        if (body['enabled'] !== undefined) {
          if (typeof body['enabled'] !== 'boolean') throw new HttpError(400, 'enabled must be true or false');
          change.enabled = body['enabled'];
        }
        const reminder = journal.updateReminder(id(m), change, now());
        if (!reminder) throw new HttpError(404, 'no such reminder');
        return send(response, 200, reminderView(reminder, now()));
      }
      if (method === 'DELETE') return send(response, journal.deleteReminder(id(m)) ? 204 : 404);
    }

    if (route === '/settings') {
      if (method === 'GET') return send(response, 200, readSettings(journal));
      if (method === 'PUT') {
        let merged: PlannerSettings;
        try {
          merged = mergeSettings(readSettings(journal), await readJson(request));
        } catch (error) {
          if (error instanceof HttpError) throw error;
          throw new HttpError(400, (error as Error).message);
        }
        journal.set('settings', merged);
        return send(response, 200, merged);
      }
    }
    if (method === 'POST' && route === '/categories') {
      const body = (await readJson(request)) as Record<string, unknown>;
      const category = body['category'];
      const kind = body['kind'];
      if (typeof category !== 'string' || !CATEGORIES.includes(category as Category) || category === 'idle') throw new HttpError(400, 'category must be one of the screen categories');
      if (kind !== 'domain' && kind !== 'process') throw new HttpError(400, 'kind must be domain or process');
      const value = text(body['value'], 'Site or app', 200);
      const file = categoriesFile();
      let updated: string;
      try {
        updated = addToCategories(await readFile(file, 'utf8'), { category: category as Category, kind, value });
      } catch (error) {
        throw new HttpError(400, (error as Error).message);
      }
      await writeFile(file, updated, 'utf8');
      deps.logger.info(`Categories: added a ${kind} to ${category}`);
      return send(response, 200, { ok: true });
    }
    if (method === 'POST' && route === '/evening/test') {
      await deps.testEvening();
      return send(response, 204);
    }
    if (method === 'POST' && route === '/projects/reminder/test') {
      if (!deps.testProjectReminder) throw new HttpError(503, 'notifications are not available');
      return send(response, 200, { sent: await deps.testProjectReminder() });
    }

    if (await healthRoutes(journal, method, route, url, request, response, dayKey(now()), now())) return;
    if (await heartRoutes(journal, method, route, url, request, response, dayKey(now()), deps.syncFitbit)) return;
    if (await exerciseRoutes(journal, method, route, url, request, response, dayKey(now()), now())) return;
    if (await trainingRoutes(journal, method, route, url, request, response, dayKey(now()), now())) return;
    const jobFor = (date: string) => jobWindow(readSettings(journal), parseLocalDate(date) as number);
    if (await proposalRoutes(journal, method, route, request, response, dayKey(now()), now(), jobFor)) return;
    if (await projectRoutes(journal, method, route, url, request, response, dayKey(now()), (date) => pcTimeOn(deps, date), now)) return;

    throw new HttpError(404, 'not found');
  };
}

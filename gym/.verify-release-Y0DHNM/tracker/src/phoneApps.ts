// Time in apps on the iPhone: a Shortcut runs when an app opens and when it closes and sends
// both to the gym app (gym/convex/http.ts, /app); the gym sync pulls them here (gymSync.ts).
// Each open→close becomes an entry "Phone: <app>", which the day view puts in its Phone lane
// beside whatever else you were doing (report/multitask.ts isPhoneEntry), and which counts as
// a distraction when its category is one (social media, video).

/** Leaving an app and coming back within this is one session. */
export const APP_JOIN_GAP_MS = 60_000;
/** Shorter than this is a glance, not a session. */
export const APP_MIN_MS = 10_000;
/** An open this old with no close lost its close; it's dropped. */
const APP_STALE_MS = 3 * 60 * 60_000;

export interface AppEvent {
  app: string;
  kind: 'open' | 'close';
  at: number;
}

export interface AppSession {
  app: string;
  start: number;
  end: number;
}

/** Categories for well-known apps, so their time counts as it does on the PC; others get none. */
const APP_CATEGORIES: Array<[RegExp, string]> = [
  [/^(instagram|tiktok|snapchat|facebook|x|twitter|threads|reddit|linkedin|pinterest)$/i, 'social media'],
  [/^(youtube|netflix|twitch|shahid|prime video|disney\+?)$/i, 'video'],
  [/news/i, 'news'],
];

export const appCategory = (app: string): string | null => APP_CATEGORIES.find(([re]) => re.test(app.trim()))?.[1] ?? null;

export const appLabel = (app: string) => `Phone: ${app}`;

/** Pairs each app's opens with its closes. `open` holds apps still open from earlier pulls (by lower-case name). */
export function sessionsFromAppEvents(events: AppEvent[], open: Record<string, { app: string; at: number }>): { sessions: AppSession[]; open: Record<string, { app: string; at: number }> } {
  const stillOpen = { ...open };
  const byApp = new Map<string, AppSession[]>();
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const key = e.app.trim().toLowerCase();
    if (!key) continue;
    if (e.kind === 'open') {
      stillOpen[key] = { app: stillOpen[key]?.app ?? e.app.trim(), at: e.at };
      continue;
    }
    const started = stillOpen[key];
    if (!started || e.at <= started.at) continue;
    delete stillOpen[key];
    if (e.at - started.at > APP_STALE_MS) continue;
    const list = byApp.get(key) ?? [];
    const last = list.at(-1);
    if (last && started.at - last.end <= APP_JOIN_GAP_MS) last.end = Math.max(last.end, e.at);
    else list.push({ app: started.app, start: started.at, end: e.at });
    byApp.set(key, list);
  }
  const sessions = [...byApp.values()].flat().filter((s) => s.end - s.start >= APP_MIN_MS).sort((a, b) => a.start - b.start);
  return { sessions, open: stillOpen };
}

interface AppJournal {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  addEntry(entry: { start: number; end: number; label: string; category: string | null }, now?: number): unknown;
  /** Stretches an entry with this label that ended at most gapMs before start to end instead; false when there's none. */
  joinEntry?(label: string, start: number, end: number, gapMs: number): boolean;
}

const OPEN_KEY = 'phoneApps.open';

/** Saves the app sessions in a set of events as Phone entries. The same events twice add nothing new. */
export function recordAppEvents(journal: AppJournal, events: AppEvent[], now = Date.now(), through = now): { added: number } {
  const stored = journal.get(OPEN_KEY);
  const open: Record<string, { app: string; at: number }> = {};
  if (stored && typeof stored === 'object') {
    for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
      const o = v as { app?: unknown; at?: unknown };
      if (typeof o?.app === 'string' && typeof o.at === 'number') open[k] = { app: o.app, at: o.at };
    }
  }
  const result = sessionsFromAppEvents(events, open);
  // A valid close may already be in this batch, even if the PC was off for days.
  for (const [key, pending] of Object.entries(result.open)) {
    if (through - pending.at > APP_STALE_MS) delete result.open[key];
  }
  // A session split across two pulls (leaving the app just as رقيب synced) is joined back up here.
  for (const s of result.sessions) {
    if (!journal.joinEntry?.(appLabel(s.app), s.start, s.end, APP_JOIN_GAP_MS)) journal.addEntry({ start: s.start, end: s.end, label: appLabel(s.app), category: appCategory(s.app) }, now);
  }
  journal.set(OPEN_KEY, result.open);
  return { added: result.sessions.length };
}

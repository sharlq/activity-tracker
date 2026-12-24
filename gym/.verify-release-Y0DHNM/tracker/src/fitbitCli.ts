// raqib fitbit [status] | connect | sync [--days N] | disconnect
//
// The Fitbit band, through the Google Health API (googleHealth.ts): signing in once, bringing
// its data in now, and what it says about today.
import { join } from 'node:path';
import { dataDir } from './config.ts';
import { openJournal } from './cliShared.ts';
import { forgetToken, GOOGLE_HEALTH_FILE, loadGoogleClient, MAX_DAYS, REDIRECT_URI, startConnect, summary, syncGoogleHealth } from './googleHealth.ts';
import { dayKey } from './planner.ts';
import type { FiveZones } from './heartZones.ts';
import { buildHeart, setMaxHr, typeName, zoneMinutesFrom } from './uiHeart.ts';

const SETUP = `Fitbit sync is not set up yet. In Google Cloud Console:
  1. Make a project and turn on the "Google Health API".
  2. OAuth consent screen: External, add your own Google account under Test users.
  3. Credentials → Create OAuth client ID → "Desktop app" (or "Web application" with the
     redirect URI ${REDIRECT_URI}).
  4. Save its ID and secret as ${join(dataDir(), GOOGLE_HEALTH_FILE)}:
       { "clientId": "….apps.googleusercontent.com", "clientSecret": "…" }
     (the JSON file Google lets you download works as it is, too)
Then run: raqib fitbit connect`;

const min = (s: number) => `${Math.round(s / 60)} min`;
export const zonesText = (z: FiveZones | null) => (z ? z.map((s, i) => `Z${i + 1} ${min(s)}`).join(' · ') : 'no zone data');
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const kcal = (n: number | null) => (n === null ? '—' : `${Math.round(n).toLocaleString('en-GB')} kcal`);

function status(): number {
  const journal = openJournal();
  try {
    const v = buildHeart(journal, dayKey(Date.now()));
    const c = v.connection;
    if (c.problem) console.log(`Not working: ${c.problem}`);
    else if (!c.setUp) {
      console.log(SETUP);
      return 0;
    } else console.log(c.connected ? 'Fitbit: connected' : 'Fitbit: set up, not connected yet (raqib fitbit connect)');
    if (c.refreshExpiresAt) console.log(`The sign-in runs out ${new Date(c.refreshExpiresAt).toLocaleString('en-GB')} (Google project in Testing): connect again after that`);
    if (c.status) console.log(`Last sync ${new Date(c.status.at).toLocaleString('en-GB')}: ${c.status.ok ? 'ok' : 'failed'}, ${c.status.message}`);
    const t = v.today;
    console.log('', `Today: ${kcal(t?.totalKcal ?? null)} burned (${kcal(t?.activeKcal ?? null)} active) · ${t?.steps ?? '—'} steps · resting HR ${t?.restingHr ?? '—'} · HRV ${t?.hrvMs !== null && t?.hrvMs !== undefined ? `${Math.round(t.hrvMs)} ms` : '—'}`);
    console.log(v.max.maxHr ? `Zones from max heart rate ${v.max.maxHr} bpm (${v.max.source === 'set' ? 'yours' : 'the band’s, from your age; set yours with: raqib fitbit max 192'}): ${v.max.zones.map((z) => `Z${z.zone} ${z.min}–${z.max}`).join(' · ')}` : 'Zones: no max heart rate yet (raqib fitbit max 192)');
    console.log(`Zones today: ${zonesText(t?.zones ?? null)}`);
    console.log(`Last 7 days: ${v.week.reduce((s, d) => s + zoneMinutesFrom(d.zones), 0)} min in Zone 2 and up`);
    for (const s of v.sessions) console.log(`  ${clock(s.start)}-${clock(s.end)}  ${s.name}  ${kcal(s.kcal)}${s.avgHr ? ` · avg ${Math.round(s.avgHr)} bpm` : ''}${s.maxHr ? ` · max ${Math.round(s.maxHr)}` : ''}  (${zonesText(s.zones)})${s.band && s.workoutId === null ? ` [band: ${typeName(s.band.type)}]` : ''}`);
    return 0;
  } finally {
    journal.close();
  }
}

async function connect(openStore: () => { close(): void }): Promise<number> {
  const client = loadGoogleClient(dataDir());
  if (!client) {
    console.log(SETUP);
    return 1;
  }
  const { openUrl } = await import('./launch.ts');
  const c = await startConnect(dataDir(), client);
  console.log(`Opening the browser to sign in. If it doesn't open, go to:\n${c.url}\n`);
  await openUrl(c.url, [520, 720], { tag: false });
  const token = await c.done;
  console.log('Connected.');
  if (token.refreshExpiresAt) console.log(`The Google project is in Testing, so this sign-in runs out ${new Date(token.refreshExpiresAt).toLocaleString('en-GB')}. Publish the app (OAuth consent screen → Publish) to keep it.`);
  return sync([], openStore);
}

async function sync(args: string[], openStore: () => { close(): void }): Promise<number> {
  const at = args.indexOf('--days');
  const days = at >= 0 ? Number(args[at + 1]) : undefined;
  if (days !== undefined && (!Number.isInteger(days) || days < 1 || days > MAX_DAYS)) {
    console.error(`--days is a whole number from 1 to ${MAX_DAYS}`);
    return 1;
  }
  // The sync writes straight to the database, so bring it up to the newest schema first.
  openStore().close();
  const r = await syncGoogleHealth(join(dataDir(), 'data.db'), dataDir(), days === undefined ? {} : { days });
  console.log(`Synced ${summary(r)}`);
  for (const p of r.problems) console.log(`  Not read: ${p}`);
  return 0;
}

export async function fitbit(args: string[], openStore: () => { close(): void }): Promise<number> {
  const [action, ...rest] = args;
  switch (action) {
    case undefined:
    case 'status':
      return status();
    case 'connect':
      return connect(openStore);
    case 'sync':
      return sync(rest, openStore);
    case 'max': {
      const value = rest[0];
      if (value === undefined) {
        console.error('Usage: raqib fitbit max 192 | max band');
        return 1;
      }
      const journal = openJournal();
      try {
        const m = setMaxHr(journal, value === 'band' || value === 'auto' ? null : Number(value));
        console.log(m.maxHr ? `Max heart rate ${m.maxHr} bpm (${m.source === 'set' ? 'yours' : 'the band’s'}): ${m.zones.map((z) => `Z${z.zone} ${z.min}–${z.max}`).join(' · ')}` : 'Back to the band’s max heart rate, once it has synced one.');
        return 0;
      } catch (error) {
        console.error((error as Error).message);
        return 1;
      } finally {
        journal.close();
      }
    }
    case 'disconnect':
      console.log(forgetToken(dataDir()) ? 'Forgot the Fitbit sign-in. (To take back access on Google’s side too: myaccount.google.com → Security → Third-party connections.)' : 'Fitbit was not connected.');
      return 0;
    default:
      console.error('Usage: raqib fitbit [status] | connect | sync [--days 14] | max 192|band | disconnect');
      return 1;
  }
}

// رقيب at the gym. Screens on the hash: today's plan day a set at a time (#/), a workout's
// summary (#/summary/<num>), past workouts (#/history), strength score and balance
// (#/strength, in strength.ts), orders for رقيب on the PC (#/orders, in orders.ts), and plans (#/plans, #/plans/<num>, #/plans/<num>/summary,
// in plans.ts). The plans and the engine's suggestions come from Convex; the rest timer
// runs here (timer.ts).
import { ConvexClient } from 'convex/browser';
import { PHONE_IDS_FROM } from '../../tracker/src/setFixes.ts';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../convex/_generated/api';
import './style.css';
import type { OrderList } from './orders.ts';
import { ordersScreen } from './orders.ts';
import type { PlanList } from './plans.ts';
import { planEditor, plansScreen, planSummary } from './plans.ts';
import type { StrengthResult } from './strength.ts';
import { bodyweightChoice, standardsChoice, strengthScreen } from './strength.ts';
import { canFloat, floating, toggleFloat } from './float.ts';
import { afterSupersetSet as afterSet, groupOf, nextUp as firstUp, tagOf } from './supersetFlow.ts';
import { addRest, canKeepAwake, keepingAwake, mmss, onRest, remaining, restNow, setKeepAwake, startRest, stopRest, unlockSound } from './timer.ts';
import { attempt, h, message, n1, store, thousands, toast } from './ui.ts';
import { forDay, requestId, SetQueue, type PendingSet } from './setQueue.ts';
import { combineToday, type Recommendations, type LiveWorkout } from './today.ts';

type TodayResult = FunctionReturnType<typeof api.training.today>;
type Today = Extract<TodayResult, { kind: 'day' }>;
type Exercise = Today['exercises'][number];
type Summary = FunctionReturnType<typeof api.training.summary>;
type Recent = FunctionReturnType<typeof api.training.recent>;

const url = import.meta.env.VITE_CONVEX_URL as string | undefined;
const client = url ? new ConvexClient(url) : null;

// ------------------------------------------------------------------ small helpers

function localDay(t = new Date()): string {
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

function shortDay(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  return d.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' });
}

/** A weight as the gym says it: "85 kg", "BW", "+5 kg", "20 kg per hand". */
function wLabel(w: number | null, e: Pick<Exercise, 'bodyweight' | 'perHand' | 'perSide'>): string {
  if (e.bodyweight) return !w ? 'BW' : `${w > 0 ? '+' : '−'}${n1(Math.abs(w))} kg`;
  return w === null ? '—' : `${n1(w)} kg${e.perHand ? ' per hand' : e.perSide ? ' per side' : ''}`;
}

// ------------------------------------------------------------------ state


let key = store.get('gym.key');
let today: TodayResult | undefined;
let date = localDay();
let dayNum: number | undefined;
let open: number | null = null;
/** What you changed in the steppers; reps go back to the next set's aim once a set is logged. */
const inputs = new Map<number, { weight?: number; reps?: number }>();
const queue = new SetQueue(url ?? '', () => localStorage);
const snapshot = 'gym.' + url + '.lastPlan';
let cached = false;
function pending() {
  return today?.kind === 'day' ? forDay(queue.rows, today.date, today.day.id) : [];
}
let unsubscribe: (() => void) | null = null;
let online = client?.connectionState().isWebSocketConnected ?? false;
let plans: PlanList | undefined;
let strength: StrengthResult | undefined;
let orders: OrderList | undefined;

function renderStrength(): void {
  if (route().name !== 'strength' || !strength) return;
  const y = window.scrollY;
  app.replaceChildren(...strengthScreen(strength, { rerender: renderStrength, refresh: start }));
  window.scrollTo(0, y);
}

function renderPlans(): void {
  const r = route();
  if (!plans || !client || !key) return;
  const ctx = { client, key, rerender: renderPlans };
  // Keep the scroll place: these screens redraw after each change.
  const y = window.scrollY;
  if (r.name === 'plans') app.replaceChildren(...plansScreen(plans, ctx));
  else if (r.name === 'plan') app.replaceChildren(...planEditor(plans, r.num, ctx));
  else if (r.name === 'planSummary') app.replaceChildren(...planSummary(plans, r.num));
  window.scrollTo(0, y);
}

function renderOrders(): void {
  if (route().name !== 'orders' || !orders || !client || !key) return;
  const y = window.scrollY;
  app.replaceChildren(...ordersScreen(orders, { client, key }));
  window.scrollTo(0, y);
}

const app = document.getElementById('app') as HTMLElement;

type Route = { name: 'today' } | { name: 'summary'; num: number } | { name: 'history' } | { name: 'strength' } | { name: 'orders' } | { name: 'plans' } | { name: 'plan'; num: number } | { name: 'planSummary'; num: number };

function route(): Route {
  const m = /^#\/summary\/(\d+)$/.exec(location.hash);
  if (m) return { name: 'summary', num: Number(m[1]) };
  const p = /^#\/plans\/(\d+)$/.exec(location.hash);
  if (p) return { name: 'plan', num: Number(p[1]) };
  const ps = /^#\/plans\/(\d+)\/summary$/.exec(location.hash);
  if (ps) return { name: 'planSummary', num: Number(ps[1]) };
  if (location.hash === '#/plans') return { name: 'plans' };
  if (location.hash === '#/history') return { name: 'history' };
  if (location.hash === '#/strength') return { name: 'strength' };
  if (location.hash === '#/orders') return { name: 'orders' };
  return { name: 'today' };
}

function watch<T>(subscribe: (cb: (v: T) => void, err: (e: Error) => void) => () => void, onValue: (v: T) => void): void {
  unsubscribe?.();
  unsubscribe = subscribe(onValue, (e) => {
    const text = message(e);
    if (/wrong key/.test(text)) {
      key = null;
      today = undefined;
      store.set(snapshot, null);
      store.set('gym.key', null);
      render();
    }
    toast(text, true);
  });
}

function start(): void {
  if (!client) return render();
  if (!key) return render();
  const r = route();
  if (r.name === 'today') {
    today = undefined;
    cached = false;
    try {
      const last = JSON.parse(store.get(snapshot) ?? 'null') as Today | null;
      if (last?.kind === 'day' && last.date === date && (dayNum === undefined || dayNum === last.day.id)) {
        today = last;
        cached = true;
      }
    } catch { store.set(snapshot, null); }
    const k = key;
    const selected = dayNum;
    watch<TodayResult>((cb, err) => {
      let history: Recommendations | undefined;
      let live: LiveWorkout | undefined;
      const update = () => {
        if (history && live !== undefined) cb(combineToday(history, live, selected));
      };
      const stopHistory = client.onUpdate(api.training.recommendations, { key: k, date }, value => {
        history = value;
        update();
      }, err);
      const stopLive = client.onUpdate(api.training.activeWorkout, { key: k, date }, value => {
        live = value;
        update();
      }, err);
      return () => { stopHistory(); stopLive(); };
    }, (v) => {
      today = v;
      cached = false;
      store.set(snapshot, v.kind === 'day' ? JSON.stringify(v) : null);
      render();
    });
  } else if (r.name === 'plans' || r.name === 'plan' || r.name === 'planSummary') {
    const k = key;
    if (plans) renderPlans();
    else app.replaceChildren(h('p', { class: 'muted pad' }, 'Loading plans…'));
    watch<PlanList>((cb, err) => client.onUpdate(api.plans.list, { key: k }, cb, err), (v) => {
      plans = v;
      renderPlans();
    });
  } else if (r.name === 'strength') {
    const k = key;
    const bodyweight = bodyweightChoice();
    if (strength) renderStrength();
    else app.replaceChildren(h('p', { class: 'muted pad' }, 'Working out your scores…'));
    watch<StrengthResult>((cb, err) => client.onUpdate(api.strength.scores, { key: k, date: localDay(), standards: standardsChoice(), ...(bodyweight !== undefined ? { bodyweight } : {}) }, cb, err), (v) => {
      strength = v;
      renderStrength();
    });
  } else if (r.name === 'orders') {
    const k = key;
    if (orders) renderOrders();
    else app.replaceChildren(h('p', { class: 'muted pad' }, 'Loading orders…'));
    watch<OrderList>((cb, err) => client.onUpdate(api.orders.list, { key: k }, cb, err), (v) => {
      orders = v;
      renderOrders();
    });
  } else if (r.name === 'summary') {
    const k = key;
    watch<Summary>((cb, err) => client.onUpdate(api.training.summary, { key: k, workoutNum: r.num }, cb, err), (v) => renderSummary(v));
  } else {
    const k = key;
    watch<Recent>((cb, err) => client.onUpdate(api.training.recent, { key: k, limit: 30 }, cb, err), (v) => renderHistory(v));
  }
  render();
}

function render(): void {
  if (!client) return void app.replaceChildren(setupNeeded());
  if (!key) return void app.replaceChildren(signIn());
  const r = route();
  if (r.name === 'today') {
    const screen = todayScreen();
    const status = syncStatus();
    if (status) {
      if (screen[0]?.tagName === 'HEADER') screen[0].append(status);
      else screen.unshift(h('div', { class: 'pad' }, status));
    }
    app.replaceChildren(...screen);
  }
  else if (app.childElementCount === 0) app.replaceChildren(h('p', { class: 'muted pad' }, 'Loading…'));
}

// ------------------------------------------------------------------ sign-in

function setupNeeded(): HTMLElement {
  return h('main', { class: 'pad center' }, h('h1', null, 'Not set up'), h('p', { class: 'muted' }, 'VITE_CONVEX_URL is missing from this build.'));
}

function signIn(): HTMLElement {
  const input = h('input', { type: 'password', autocomplete: 'current-password', placeholder: 'Gym key', 'aria-label': 'Gym key', class: 'field' }) as HTMLInputElement;
  const go = async () => {
    const k = input.value.trim();
    if (!k) return;
    try {
      await client!.query(api.training.ping, { key: k });
      key = k;
      store.set('gym.key', k);
      sendWaiting();
      start();
    } catch (e) {
      toast(message(e), true);
    }
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && void go());
  return h(
    'main',
    { class: 'pad signin' },
    h('img', { src: '/icon.svg', alt: '', width: 72, height: 72 }),
    h('h1', null, 'رقيب · Gym'),
    h('p', { class: 'muted' }, 'Enter your gym key once. It stays on this phone.'),
    input,
    h('button', { class: 'btn primary big', onclick: () => void go() }, 'Sign in'),
  );
}

// ------------------------------------------------------------------ today

function done(e: Exercise): number {
  return e.logged.length + pending().filter((p) => p.exerciseNum === e.num).length;
}

// Supersets go in rounds (supersetFlow.ts); these count pending sets as done.
const nextUp = (all: Exercise[]) => firstUp(all, done);
const afterSupersetSet = (e: Exercise, all: Exercise[]) => afterSet(e, all, done);

/**
 * Today's reps to aim for, set by set, at the suggested weight. "Same weight: beat your reps"
 * becomes one more than last time on each set; a set already at or past the top of the range
 * aims to match it (never fewer than last time). A set with nothing at this weight before
 * (new lift, weight just added, or a set more than last time) aims for the bottom of the range.
 */
function aimsOf(e: Exercise): number[] {
  return Array.from({ length: Math.max(1, e.sets) }, (_, i) => {
    const last = e.beat?.[i];
    if (last === undefined) return e.repMin;
    return last >= e.repMax ? last : Math.max(e.repMin, last + 1);
  });
}
const aimAt = (e: Exercise, i: number) => {
  const aims = aimsOf(e);
  return aims[i] ?? (aims.at(-1) as number);
};

function defaults(e: Exercise): { weight: number; reps: number } {
  const set = inputs.get(e.num);
  const mine = pending().filter((p) => p.exerciseNum === e.num).at(-1);
  const last = e.logged.at(-1);
  const weight = set?.weight ?? mine?.weight ?? (last ? (last.weight ?? 0) : e.suggested);
  // At the suggested weight the next set's aim; at another, what you did last set.
  const reps = set?.reps ?? (weight === e.suggested ? aimAt(e, done(e)) : (mine?.reps ?? last?.reps ?? e.repMin));
  return { weight, reps };
}

function stepper(label: string, value: number, step: number, min: number, onChange: (v: number) => void, decimal: boolean): HTMLElement {
  const field = h('input', {
    type: 'number', inputmode: decimal ? 'decimal' : 'numeric', step: decimal ? 'any' : '1', min, value: n1(value), 'aria-label': label, class: 'step-value',
  }) as HTMLInputElement;
  field.addEventListener('change', () => {
    const v = Number(field.value);
    if (Number.isFinite(v) && v >= min) onChange(decimal ? Math.round(v * 100) / 100 : Math.round(v));
  });
  field.addEventListener('focus', () => field.select());
  const bump = (d: number) => () => {
    const v = Math.max(min, Math.round((Number(field.value || 0) + d) * 100) / 100);
    field.value = n1(v);
    onChange(v);
  };
  return h(
    'div',
    { class: 'stepper' },
    h('span', { class: 'step-label' }, label),
    h('div', { class: 'step-row' }, h('button', { class: 'btn step', onclick: bump(-step), 'aria-label': `Less ${label}` }, '−'), field, h('button', { class: 'btn step', onclick: bump(step), 'aria-label': `More ${label}` }, '+')),
  );
}

const weightField = (e: Exercise) => (e.bodyweight ? 'Added kg' : e.perHand ? 'kg per hand' : e.perSide ? 'kg per side' : 'kg');

/** A small stroke icon (fixed markup, no data in it). */
function icon(paths: string): HTMLElement {
  const s = h('span', { class: 'icon', 'aria-hidden': 'true' });
  s.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
  return s;
}
const PENCIL = '<path d="M4 20h4L19 9l-4-4L4 16v4z"></path>';
const MENU = '<path d="M4 7h16M4 12h16M4 17h16"></path>';

const STATUS: Record<string, [string, string]> = { ahead: ['Ahead of goal', 'good'], 'on track': ['On track', 'accent'], behind: ['Behind goal', 'danger'] };
const VERDICT: Record<string, [string, string]> = { ADD_WEIGHT: ['Add weight', 'good'], HOLD: ['Same weight', 'accent'], TOO_HEAVY: ['Too heavy', 'danger'] };

/** How hard a set was, as reps left in the tank; stored as RPE so the PC reads it too. */
const EFFORT = [
  { label: 'Easy', sub: '3+ left', rpe: 7 },
  { label: 'Solid', sub: '1–2 left', rpe: 8.5 },
  { label: 'All out', sub: '0 left', rpe: 10 },
] as const;
const effortOf = (rpe: number | null) => (rpe === null ? null : rpe <= 7.5 ? EFFORT[0] : rpe < 9.5 ? EFFORT[1] : EFFORT[2]);

function effortChips(current: number | null, pick: (rpe: number | null) => void): HTMLElement {
  const on = effortOf(current);
  return h(
    'div',
    { class: 'effort', role: 'group', 'aria-label': 'How hard it was' },
    ...EFFORT.map((x) => h('button', { class: `btn effort-btn${on === x ? ' picked' : ''}`, 'aria-pressed': String(on === x), onclick: () => pick(on === x ? null : x.rpe) }, x.label, h('span', { class: 'effort-sub' }, x.sub))),
  );
}

/** A logged set being fixed in the dock. */
let editing: { exercise: number; workoutNum: number; setId: number; no: number; weight: number; reps: number; rpe: number | null } | null = null;
/** The "finish with sets left?" sheet is up. */
let confirming = false;

// The number also identifies a PC workout while an older server is still deployed.
function onPc(): boolean {
  const w = today?.kind === 'day' ? today.workout : null;
  return !!w && (w.origin === 'pc' || w.num < PHONE_IDS_FROM);
}

function syncStatus(): HTMLElement | null {
  const n = queue.rows.length;
  const failed = queue.rows.filter((p) => queue.failed.has(p.requestId));
  const last = queue.lastSaved ? 'Last set synced ' + new Date(queue.lastSaved).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
  if (!n && !last && online && !cached && !queue.storageError) return null;
  const state = !online ? 'Offline' : cached ? 'Checking saved plan' : '';
  const count = n ? `${n} set${n === 1 ? '' : 's'} on this phone awaiting sync` : '';
  return h('div', { class: n || !online || queue.storageError ? 'note sync-status' : 'muted small' },
    h('div', { role: 'status' }, [state, count, last].filter(Boolean).join(' · ')),
    queue.storageError ? h('p', null, 'Some phone storage could not be read. Keep this page open and check storage access.') : null,
    failed.map((p) => h('div', { class: 'sync-failure' },
      h('strong', null, `${shortDay(p.date)} · ${p.name} · ${n1(p.weight)} kg × ${p.reps}`),
      h('div', null, queue.failed.get(p.requestId)),
      h('button', { class: 'btn small', disabled: !online, onclick: () => { void sendSet(p); render(); } }, 'Retry'),
      h('button', { class: 'btn small ghost', onclick: () => {
        if (!confirm('Stop retrying this set? This removes only the phone copy. Check your workout before logging it again.')) return;
        try { queue.remove(p.requestId); render(); } catch { toast('Could not remove this phone copy', true); }
      } }, 'Discard phone copy'))));
}

async function sendSet(row: PendingSet, undo?: { exercise: Exercise; number: number }) {
  if (!key || !client) return;
  const k = key;
  const result = await queue.send(row, ({ name: _name, ...args }) => client.mutation(api.training.logSet, { key: k, ...args }), (err) => {
    const detail = message(err);
    if (detail.includes(k) || detail.length > 160) return 'Sync failed. Check the connection and server version, then retry.';
    return detail;
  });
  if (route().name !== 'today' || key !== k) return;
  render();
  if (result && undo && today?.kind === 'day' && today.date === row.date && today.day.id === row.dayNum) {
    const e = undo.exercise;
    toast(`Set ${undo.number} logged · ${wLabel(row.weight, e)} × ${row.reps}`, false, { label: 'Undo', run: () => void undoLog(e, result) });
  }
}

function sendWaiting() {
  // Submit in tap order. Convex sends these in order on reconnect, before endRest.
  for (const row of queue.rows) if (!queue.failed.has(row.requestId)) void sendSet(row);
}

function logSet(e: Exercise, all: Exercise[]): void {
  if (onPc()) return toast('Continue this workout on the PC.', true);
  if (today?.kind !== 'day') return;
  unlockSound();
  const { weight, reps } = defaults(e);
  const row = {
    requestId: requestId(), date: today.date, dayNum: today.day.id, exerciseNum: e.num,
    ...(today.workout ? { expectedWorkout: today.workout.num } : {}),
    name: e.name, weight, reps, at: Date.now(),
  };
  try { queue.add(row); }
  catch { return toast('Set not logged. Allow phone storage or free space and try again.', true); }
  // The weight carries on (it's the last set's now); reps start again from the next set's aim.
  inputs.delete(e.num);
  const n = done(e);
  if (e.superset) {
    // A superset: straight on to the next member, and rest once the round is done.
    const { next, rest } = afterSupersetSet(e, all);
    if (next) open = next.num;
    if (!rest) stopRest();
    else if (next?.superset?.num === e.superset.num) startRest(e.superset.restSeconds, `Round ${done(next) + 1} next: ${tagOf(next)} ${next.name}`);
    else if (next) startRest(e.superset.restSeconds, `Next: ${next.name}`);
    else stopRest();
  } else {
    // Rest starts now; the last set of an exercise moves on to the next one.
    const next = n >= e.sets ? nextUp(all.filter((x) => x.num !== e.num)) : undefined;
    if (n >= e.sets && next) open = next.num;
    if (n < e.sets || next) startRest(e.restSeconds, n >= e.sets ? `Next: ${next!.name}` : `Set ${n + 1} of ${e.sets} next`);
    else stopRest();
  }
  render();
  void sendSet(row, { exercise: e, number: n });
}

/** Undo of a set just logged: it goes, and so does the rest it started. */
async function undoLog(e: Exercise, res: { workoutNum: number; setNum: number }): Promise<void> {
  stopRest();
  open = e.num;
  if (await attempt(() => client!.mutation(api.training.deleteSet, { key: key!, workoutNum: res.workoutNum, setNum: res.setNum }), 'Set taken back')) render();
}

async function saveEdit(ed: NonNullable<typeof editing>): Promise<void> {
  editing = null;
  render();
  try {
    const before = await client!.mutation(api.training.editSet, { key: key!, workoutNum: ed.workoutNum, setNum: ed.setId, weight: ed.weight, reps: ed.reps, rpe: ed.rpe });
    toast(`Set ${ed.no} saved`, false, {
      label: 'Undo',
      run: () =>
        void attempt(
          () => client!.mutation(api.training.editSet, { key: key!, workoutNum: ed.workoutNum, setNum: ed.setId, weight: before.weight ?? 0, ...(before.reps !== null ? { reps: before.reps } : {}), rpe: before.rpe }),
          'Change undone',
        ),
    });
  } catch (err) {
    toast(message(err), true);
  }
}

async function removeSet(ed: NonNullable<typeof editing>): Promise<void> {
  editing = null;
  render();
  try {
    const gone = await client!.mutation(api.training.deleteSet, { key: key!, workoutNum: ed.workoutNum, setNum: ed.setId });
    toast(`Set ${ed.no} removed`, false, { label: 'Undo', run: () => void attempt(() => client!.mutation(api.training.restoreSet, { key: key!, workoutNum: ed.workoutNum, set: gone }), 'Set put back') });
  } catch (err) {
    toast(message(err), true);
  }
}

const REST_CHOICES = [60, 90, 120, 150, 180, 240, 300];

function restPicker(e: Exercise): HTMLElement {
  const select = h(
    'select',
    { class: 'rest-pick', 'aria-label': `Rest after each set of ${e.name}` },
    ...[...new Set([...REST_CHOICES, e.restSeconds])].sort((a, b) => a - b).map((s) => h('option', { value: s, ...(s === e.restSeconds ? { selected: true } : {}) }, `Rest ${mmss(s)}`)),
  ) as HTMLSelectElement;
  select.addEventListener('change', async () => {
    try {
      await client!.mutation(api.training.setRest, { key: key!, exerciseNum: e.num, seconds: Number(select.value) });
      toast(`Rest for ${e.name}: ${mmss(Number(select.value))}`);
    } catch (err) {
      toast(message(err), true);
    }
  });
  return select;
}

/** A superset's rest after each round, from now on. */
function supersetRestPicker(e: Exercise): HTMLElement {
  const ss = e.superset!;
  const select = h(
    'select',
    { class: 'rest-pick', 'aria-label': `Rest after each round of superset ${ss.label}` },
    ...[...new Set([...REST_CHOICES, ss.restSeconds])].sort((a, b) => a - b).map((s) => h('option', { value: s, ...(s === ss.restSeconds ? { selected: true } : {}) }, `Rest ${mmss(s)} per round`)),
  ) as HTMLSelectElement;
  select.addEventListener('change', () => void attempt(() => client!.mutation(api.plans.updateSuperset, { key: key!, supersetNum: ss.num, restSeconds: Number(select.value) }), `Superset ${ss.label}: rest ${mmss(Number(select.value))} after each round`));
  return select;
}

/** The superset's members side by side under one label, its rest after each round. */
function supersetBlock(members: Exercise[], all: Exercise[], workoutNum: number | null): HTMLElement {
  const first = members[0]!;
  const ss = first.superset!;
  const rounds = Math.max(...members.map((m) => m.sets));
  const round = Math.min(rounds, Math.min(...members.filter((m) => done(m) < m.sets).map(done).concat(rounds)) + 1);
  const finished = members.every((m) => done(m) >= m.sets);
  return h(
    'section',
    { class: `superset${finished ? ' complete' : ''}`, 'aria-label': `Superset ${ss.label}` },
    h(
      'div',
      { class: 'ss-head' },
      h('span', { class: 'ss-badge' }, `Superset ${ss.label}`),
      h('span', { class: 'muted small grow' }, finished ? `${rounds} rounds done` : `Round ${round} of ${rounds} · a set of each, then rest`),
      supersetRestPicker(first),
    ),
    ...members.map((m) => exerciseCard(m, all, workoutNum)),
  );
}

/** The day's cards, a superset's members together in one block. */
function exerciseList(all: Exercise[], workoutNum: number | null): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const e of all) {
    if (!e.superset) out.push(exerciseCard(e, all, workoutNum));
    else if (e.superset.order === 1 || !all.some((x) => x.superset?.num === e.superset!.num && x.superset.order < e.superset!.order)) out.push(supersetBlock(groupOf(e, all), all, workoutNum));
  }
  return out;
}

/** The plan's number of sets for this exercise, from now on (the engine judges that many). */
function plannedSets(e: Exercise): HTMLElement {
  const change = (by: number) => () => {
    const sets = e.planSets + by;
    if (sets < 1 || sets > 10) return;
    void attempt(() => client!.mutation(api.plans.updateExercise, { key: key!, exerciseNum: e.num, sets }), `${e.name}: ${sets} sets from now on`);
  };
  return h(
    'div',
    { class: 'planned' },
    h('span', { class: 'muted small' }, 'Planned sets'),
    h('button', { class: 'btn ghost small', onclick: change(-1), disabled: e.planSets <= 1, 'aria-label': 'One planned set fewer' }, '−'),
    h('strong', null, String(e.planSets)),
    h('button', { class: 'btn ghost small', onclick: change(1), disabled: e.planSets >= 10, 'aria-label': 'One planned set more' }, '+'),
  );
}

/** Rest before each logged set since the one logged before it in the workout (any exercise): until Skip/Done, else until the set. */
function gapsOf(all: Exercise[]): Map<number, number> {
  const timed = all.flatMap((x) => x.logged).filter((s) => s.at !== null).sort((a, b) => (a.at as number) - (b.at as number));
  return new Map(
    timed.slice(1).map((s, i) => {
      const prev = timed[i]!;
      const until = prev.restEnd !== null && prev.restEnd >= (prev.at as number) ? Math.min(prev.restEnd, s.at as number) : (s.at as number);
      return [s.id, Math.round((until - (prev.at as number)) / 1000)];
    }),
  );
}

/** When Skip/Done was pressed on this page, so the clock stops at once (the server's restEnd follows). */
let restEndedAt: number | null = null;

/** Skip/Done: the timer goes, and the rest after the last set ends now. */
function endRest(): void {
  const at = Date.now();
  const resting = !!restNow();
  stopRest();
  if (!resting || lastLoggedAt(today?.kind === 'day' ? today.exercises : []) === null) return;
  restEndedAt = at;
  render();
  // Sent after any set still saving (Convex keeps a client's mutations in order), so it lands on that one.
  void client?.mutation(api.training.endRest, { key: key!, date, at }).catch(() => undefined);
}

/** When the last set was logged: a pending one counts from its tap. */
function lastLoggedAt(all: Exercise[]): number | null {
  const times = [...all.flatMap((x) => x.logged.map((s) => s.at)), ...pending().map((p) => p.at)].filter((t): t is number => t !== null);
  return times.length ? Math.max(...times) : null;
}

/** The clock since the last set: counts on its own, so it's right even when the rest timer was missed. */
let sinceTick = 0;
function sinceLastSet(t: { exercises: Exercise[]; workout: { end: number | null } | null }): HTMLElement | null {
  window.clearInterval(sinceTick);
  const last = lastLoggedAt(t.exercises);
  if (last === null || t.workout?.end) return null;
  // Skip/Done after that set: the rest is over and stays at what it was.
  const ended = Math.max(restEndedAt ?? 0, ...t.exercises.flatMap((x) => x.logged.filter((s) => s.at === last).map((s) => s.restEnd ?? 0)));
  if (ended >= last) return h('span', { class: 'since', 'aria-label': 'Rest after your last set' }, 'Rested ', h('strong', { class: 'since-time' }, mmss(Math.round((ended - last) / 1000))));
  const value = h('strong', { class: 'since-time' }, mmss(Math.max(0, Math.round((Date.now() - last) / 1000))));
  sinceTick = window.setInterval(() => {
    if (!value.isConnected) return window.clearInterval(sinceTick);
    value.textContent = mmss(Math.max(0, Math.round((Date.now() - last) / 1000)));
  }, 1000);
  return h('span', { class: 'since', role: 'timer', 'aria-label': 'Time since your last set' }, 'Since last set ', value);
}

/** Reps against today's aim for that set, at the suggested weight. */
function compared(reps: number | null, aim: number | undefined): HTMLElement | null {
  if (reps === null || aim === undefined) return null;
  const d = reps - aim;
  return h('span', { class: `set-cmp${d >= 0 ? ' good' : ' warn'}` }, d > 0 ? `aim ${aim}, beat by ${d}` : d < 0 ? `aim ${aim}, ${-d} short` : `hit aim ${aim}`);
}

/** Pieces joined with " · ". */
function dotted(...parts: (HTMLElement | string | null)[]): HTMLElement | null {
  const kept = parts.filter((p): p is HTMLElement | string => p !== null);
  return kept.length ? h('span', { class: 'set-sub' }, ...kept.flatMap((p, i) => (i ? [' · ', p] : [p]))) : null;
}

function exerciseCard(e: Exercise, all: Exercise[], workoutNum: number | null): HTMLElement {
  const readOnly = onPc();
  const count = done(e);
  const complete = count >= e.sets;
  const isOpen = open === e.num;
  const head = h(
    'button',
    { class: 'ex-head', onclick: () => ((open = isOpen ? null : e.num), (editing = null), render()), 'aria-expanded': String(isOpen) },
    h('span', { class: `ex-dot${complete ? ' done' : count ? ' some' : ''}`, 'aria-hidden': 'true' }, complete ? '✓' : ''),
    tagOf(e) ? h('span', { class: 'ss-tag', 'aria-label': `Superset ${tagOf(e)}` }, tagOf(e)) : null,
    h('span', { class: 'ex-name', dir: 'auto' }, e.name),
    h('span', { class: 'ex-meta' }, `${count}/${e.sets}`, h('span', { class: 'ex-weight' }, wLabel(e.suggested, e))),
  );
  if (!isOpen) return h('section', { class: `ex${complete ? ' complete' : ''}`, id: `ex-${e.num}` }, head);

  const { weight, reps } = defaults(e);
  const progress = e.progress ? STATUS[e.progress.status] : null;
  const gaps = gapsOf(all);
  // "Last time" reps only mean something at the weight they were done at.
  const atAim = (w: number | null) => (w ?? 0) === e.suggested;
  const lastAt = lastLoggedAt(all);
  const rows: HTMLElement[] = [
    ...e.logged.map((s, i) => {
      const w = s.weight ?? (e.bodyweight ? 0 : null);
      const gap = gaps.get(s.id);
      const isEditing = editing?.setId === s.id;
      return h(
        'li',
        null,
        h(
          readOnly ? 'div' : 'button',
          {
            class: `set logged${isEditing ? ' editing' : ''}`,
            'aria-label': readOnly ? null : `Edit set ${i + 1}: ${wLabel(w, e)} × ${s.reps ?? '—'}`,
            onclick: readOnly ? undefined : () => {
              if (workoutNum === null) return;
              editing = { exercise: e.num, workoutNum, setId: s.id, no: i + 1, weight: w ?? 0, reps: s.reps ?? 0, rpe: s.rpe };
              render();
            },
          },
          h('span', { class: 'set-no' }, `Set ${i + 1}`),
          h('span', { class: 'set-what' }, `${wLabel(w, e)} × ${s.reps ?? '—'}`, dotted(compared(s.reps, atAim(w) ? aimAt(e, i) : undefined), gap !== undefined ? `rested ${mmss(gap)}` : null, effortOf(s.rpe)?.label ?? null)),
          readOnly ? null : icon(PENCIL),
        ),
      );
    }),
    ...pending()
      .filter((p) => p.exerciseNum === e.num)
      .map((p, i) => h('li', { class: 'set saving' }, h('span', { class: 'set-no' }, `Set ${e.logged.length + i + 1}`), h('span', { class: 'set-what' }, `${wLabel(p.weight, e)} × ${p.reps}`), h('span', { class: 'muted small' }, queue.failed.has(p.requestId) ? 'retry above' : online ? 'saving…' : 'waiting for signal'))),
  ];
  // Sets still to do: weight × today's aim, and last time's reps beside it.
  const lastTime = (k: number) => (e.beat && atAim(weight) && e.beat[k] !== undefined ? `last time ${e.beat[k]}` : null);
  if (!readOnly && !complete && !editing) {
    rows.push(
      h(
        'li',
        { class: 'set current' },
        h('span', { class: 'set-no' }, `Set ${count + 1}`),
        h(
          'span',
          { class: 'set-what' },
          h('span', { id: 'cur-what' }, `${wLabel(weight, e)} × ${reps}`),
          dotted(atAim(weight) ? h('strong', { class: 'set-aim' }, `aim ${aimAt(e, count)}`) : `${e.repMin}–${e.repMax} reps`, lastTime(count)),
        ),
        h('button', { class: 'btn primary', onclick: () => void logSet(e, all), 'aria-label': `Log set ${count + 1}` }, 'Log'),
      ),
    );
  }
  for (let k = readOnly ? count : complete ? e.sets : count + 1; k < e.sets; k++) {
    rows.push(
      h(
        'li',
        { class: 'set future' },
        h('span', { class: 'set-no' }, `Set ${k + 1}`),
        h('span', { class: 'set-what' }, atAim(weight) ? h('span', null, wLabel(weight, e), ' × ', h('strong', { class: 'set-aim' }, String(aimAt(e, k)))) : `${wLabel(weight, e)} × ${e.repMin}–${e.repMax}`, dotted(lastTime(k))),
      ),
    );
  }

  // One tap for how the set just logged felt; it goes once answered, or once another set is in.
  const latest = e.logged.at(-1);
  const askEffort = workoutNum !== null && !editing && latest !== undefined && latest.rpe === null && latest.at !== null && latest.at === lastAt && Date.now() - latest.at < 20 * 60_000;
  return h(
    'section',
    { class: `ex open${complete ? ' complete' : ''}`, id: `ex-${e.num}` },
    head,
    h(
      'div',
      { class: 'ex-body' },
      h(
        'div',
        { class: 'ex-plan' },
        h('span', null, `${e.sets} × ${e.repMin}–${e.repMax}`),
        progress ? h('span', { class: `badge ${progress[1]}` }, progress[0]) : null,
        // A superset member rests after the round (set on the superset), not after its own sets.
        e.superset ? h('span', { class: 'muted small' }, `Rest after round ${mmss(e.superset.restSeconds)}`) : restPicker(e),
      ),
      e.last
        ? h('p', { class: 'muted small' }, `Last ${shortDay(e.last.day)}: ${wLabel(e.last.weight, e)} × ${e.last.reps.join('/')}`, e.lastVerdict ? `. ${e.lastVerdict}` : '')
        : h('p', { class: 'muted small' }, 'First time on the plan'),
      e.setsReason ? h('p', { class: 'small' }, h('span', { class: 'badge accent' }, `${e.sets} sets`), ` ${e.setsReason}`) : null,
      ...e.flags.map((f) => h('p', { class: 'note' }, f.message)),
      e.note ? h('p', { class: 'muted small', dir: 'auto' }, e.note) : null,
      h('ol', { class: 'sets' }, rows),
      !readOnly && askEffort
        ? h(
            'div',
            { class: 'effort-ask' },
            h('p', { class: 'small' }, h('strong', null, `How hard was set ${e.logged.length}?`), h('span', { class: 'muted' }, ' Optional')),
            effortChips(null, (rpe) => void attempt(() => client!.mutation(api.training.editSet, { key: key!, workoutNum, setNum: latest.id, rpe }), rpe === null ? undefined : `Set ${e.logged.length}: ${effortOf(rpe)!.label}`)),
          )
        : null,
      // The engine's call needs the whole session: shown once the planned sets are in.
      e.now && e.logged.length >= e.sets ? h('p', { class: `now ${VERDICT[e.now.kind]?.[1] ?? ''}` }, e.now.message) : null,
      plannedSets(e),
    ),
  );
}

const logText = (e: Exercise) => {
  const c = done(e);
  const { weight, reps } = defaults(e);
  return `${c >= e.sets ? 'Log extra set' : `Log set ${c + 1}`} · ${wLabel(weight, e)} × ${reps}`;
};

/** The stepper changed: the dock's button and the highlighted row say the new numbers. */
function updateLive(e: Exercise): void {
  const { weight, reps } = defaults(e);
  const b = document.getElementById('log-btn');
  if (b) b.textContent = logText(e);
  const c = document.getElementById('cur-what');
  if (c) c.textContent = `${wLabel(weight, e)} × ${reps}`;
}

/** Pinned to the bottom, under the thumb: the next set's weight and reps and its Log button, or the set being fixed. */
function dock(t: Today, e: Exercise): HTMLElement {
  if (editing && editing.exercise === e.num) {
    const ed = editing;
    return h(
      'div',
      { class: 'dock', id: 'dock' },
      h('div', { class: 'dock-head' }, h('span', { dir: 'auto' }, `Editing set ${ed.no} · ${e.name}`)),
      h('div', { class: 'inputs' }, stepper(weightField(e), ed.weight, e.step, e.bodyweight ? -200 : 0, (v) => (ed.weight = v), true), stepper('Reps', ed.reps, 1, 0, (v) => (ed.reps = v), false)),
      effortChips(ed.rpe, (rpe) => ((ed.rpe = rpe), render())),
      h(
        'div',
        { class: 'dock-actions' },
        h('button', { class: 'btn danger-ghost', onclick: () => void removeSet(ed) }, 'Remove'),
        h('button', { class: 'btn', onclick: () => ((editing = null), render()) }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => void saveEdit(ed) }, 'Save'),
      ),
    );
  }
  const count = done(e);
  const { weight, reps } = defaults(e);
  const set = (patch: Partial<{ weight: number; reps: number }>) => {
    inputs.set(e.num, { ...inputs.get(e.num), ...patch });
    updateLive(e);
  };
  return h(
    'div',
    { class: 'dock', id: 'dock' },
    h('div', { class: 'dock-head' }, h('span', { dir: 'auto' }, `${tagOf(e) ? `${tagOf(e)} · ` : ''}${count >= e.sets ? `Extra set ${count + 1}` : `Set ${count + 1} of ${e.sets}`} · ${e.name}`), sinceLastSet(t)),
    h('div', { class: 'inputs' }, stepper(weightField(e), weight, e.step, e.bodyweight ? -200 : 0, (v) => set({ weight: v }), true), stepper('Reps', reps, 1, 0, (v) => set({ reps: v }), false)),
    h('button', { class: 'btn primary big', id: 'log-btn', onclick: () => void logSet(e, t.exercises) }, logText(e)),
  );
}

async function finish(t: Today): Promise<void> {
  if (!t.workout) return;
  if (pending().length) return toast('Wait for the last set to save', true);
  try {
    await client!.mutation(api.training.finish, { key: key!, workoutNum: t.workout.num, end: Date.now() });
    stopRest();
    // Saving the workout has succeeded. If caching fails the recap query can still compute it.
    await client!.mutation(api.training.prepareReports, {
      key: key!, workoutNum: t.workout.num, standards: standardsChoice(), bodyweight: bodyweightChoice(),
    }).catch(() => undefined);
    location.hash = `#/summary/${t.workout.num}`;
  } catch (err) {
    toast(message(err), true);
  }
}

const unfinished = (t: Today) => t.exercises.filter((e) => done(e) < e.sets);

/** Before finishing with sets left: what's not done, and what that means for next time. */
function finishSheet(t: Today): HTMLElement {
  const left = unfinished(t);
  const partial = left.filter((e) => done(e) > 0);
  const first = (partial[0] ?? left[0]) as Exercise;
  const total = t.exercises.reduce((n, e) => n + e.sets, 0);
  const logged = t.exercises.reduce((n, e) => n + Math.min(done(e), e.sets), 0);
  const minutes = t.workout?.start ? Math.round((Date.now() - t.workout.start) / 60_000) : null;
  const close = () => ((confirming = false), render());
  const why = [
    partial.length ? `A half-done lift counts as a short session, so it usually holds the weight next time.` : null,
    left.length > partial.length ? `Lifts you didn't start keep their aim.` : null,
  ].filter(Boolean);
  return h(
    'div',
    { class: 'sheet-wrap', onclick: (ev: MouseEvent) => ev.target === ev.currentTarget && close() },
    h(
      'section',
      { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'finish-title' },
      h('h2', { id: 'finish-title', dir: 'auto' }, `Finish ${t.day.name}?`),
      h('p', { class: 'muted' }, `${logged} of ${total} planned sets done${minutes !== null ? ` · ${minutes} min` : ''}`),
      h(
        'ul',
        { class: 'left-list' },
        ...left.map((e) => h('li', { class: done(e) ? 'part' : '' }, h('span', { dir: 'auto' }, e.name), h('span', { class: 'small' }, done(e) ? `${done(e)} of ${e.sets} sets` : `not started · ${e.sets} sets`))),
      ),
      h('p', { class: 'muted small' }, why.join(' ')),
      h(
        'button',
        {
          class: 'btn primary big',
          onclick: () => {
            confirming = false;
            editing = null;
            open = first.num;
            render();
            document.getElementById(`ex-${first.num}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
          },
        },
        `Keep training: ${first.name}`,
      ),
      h('button', { class: 'btn big', onclick: () => ((confirming = false), void finish(t)) }, 'Finish anyway'),
    ),
  );
}

function todayScreen(): HTMLElement[] {
  if (today === undefined) return [h('p', { class: 'muted pad' }, online ? 'Loading today’s plan…' : 'Connect to load today’s plan.')];
  if (today.kind === 'no plan') {
    return [h('main', { class: 'pad center stack' }, h('h1', null, 'No plan yet'), h('p', { class: 'muted' }, 'Make one here, or push the plan from the PC (npm run push-from-pc).'), h('a', { class: 'btn primary big', href: '#/plans' }, 'Make a plan'))];
  }
  if (today.kind === 'empty plan') {
    return [h('main', { class: 'pad center stack' }, h('p', { class: 'eyebrow' }, today.plan.name), h('h1', null, 'This plan has no days yet'), h('a', { class: 'btn primary big', href: `#/plans/${today.plan.num}` }, 'Add days and exercises'))];
  }
  const t = today;
  if (open === null || !t.exercises.some((e) => e.num === open)) open = (nextUp(t.exercises) ?? t.exercises[0])?.num ?? null;
  // A set being fixed that's gone (removed on the PC, say) closes the editor.
  if (editing && !t.exercises.some((e) => e.logged.some((s) => s.id === editing!.setId))) editing = null;
  const readOnly = onPc();
  if (readOnly) {
    editing = null;
    confirming = false;
  }
  const current = t.exercises.find((e) => e.num === open);
  const total = t.exercises.reduce((n, e) => n + e.sets, 0);
  const logged = t.exercises.reduce((n, e) => n + Math.min(done(e), e.sets), 0);
  const awake = canKeepAwake()
    ? h('button', { class: `btn ghost small${keepingAwake() ? ' on' : ''}`, onclick: async () => (await setKeepAwake(!keepingAwake()), render()), 'aria-pressed': String(keepingAwake()) }, keepingAwake() ? '☀ Screen on' : '☾ Screen can sleep')
    : null;
  const switchDay = (num: number) => () => {
    dayNum = num;
    open = null;
    editing = null;
    inputs.clear();
    start();
  };
  const workout = t.workout;
  return [
    h(
      'header',
      { class: 'top' },
      h(
        'div',
        { class: 'top-row' },
        h('div', { class: 'grow' }, h('p', { class: 'eyebrow' }, `${shortDay(t.date)} · `, h('a', { href: `#/plans/${t.plan.num}`, class: 'plan-link' }, t.plan.name)), h('h1', null, t.day.name)),
        h(
          'details',
          { class: 'menu' },
          h('summary', { class: 'btn ghost menu-btn', 'aria-label': 'Menu' }, icon(MENU)),
          h('nav', { class: 'menu-list' }, h('a', { href: '#/strength' }, 'Strength score'), h('a', { href: '#/plans' }, 'Plans'), h('a', { href: '#/history' }, 'Past workouts'), h('a', { href: '#/orders' }, 'Orders for رقيب')),
        ),
      ),
      h(
        'div',
        { class: 'chips', role: 'tablist', 'aria-label': 'Plan day' },
        ...t.days.map((d) =>
          h(
            'button',
            { class: `chip${d.id === t.day.id ? ' on' : ''}`, role: 'tab', 'aria-selected': String(d.id === t.day.id), disabled: !online, onclick: switchDay(d.id) },
            d.name,
            d.id === t.next && d.id !== t.started ? h('span', { class: 'chip-dot' }, h('span', { 'aria-hidden': 'true' }, '•'), h('span', { class: 'sr-only' }, ' (next in the rotation)')) : null,
          ),
        ),
      ),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': logged }, h('span', { style: `width:${total ? (logged / total) * 100 : 0}%` })),
      h('div', { class: 'top-row small' }, h('span', { class: 'muted' }, `${logged} of ${total} sets`), awake),
      readOnly ? h('p', { class: 'note', role: 'status' }, 'This workout started on the PC. Continue it there, or select another plan day to log a separate workout.') :
        t.started !== null && t.started !== t.day.id ? h('p', { class: 'note' }, 'You already started another plan day today. Sets here go into a separate workout.') : null,
      t.day.note ? h('p', { class: 'muted small', dir: 'auto' }, t.day.note) : null,
    ),
    h('main', { class: 'list' }, ...exerciseList(t.exercises, workout?.num ?? null)),
    h(
      'footer',
      { class: 'finish' },
      readOnly && workout ? h('a', { class: 'btn big', href: `#/summary/${workout.num}` }, 'See summary') : workout
        ? h(
            'button',
            { class: 'btn big', onclick: () => (!workout.end && unfinished(t).length ? ((confirming = true), render()) : void finish(t)) },
            workout.end ? 'See summary' : 'Finish workout',
          )
        : h('p', { class: 'muted small center' }, 'The workout starts with your first set.'),
    ),
    ...(current && !readOnly ? [dock(t, current)] : []),
    ...(confirming && workout ? [finishSheet(t)] : []),
  ];
}

// ------------------------------------------------------------------ summary

function tile(label: string, value: string, sub?: string): HTMLElement {
  return h('div', { class: 'tile' }, h('span', { class: 'tile-label' }, label), h('strong', { class: 'tile-value' }, value), sub ? h('span', { class: 'muted small' }, sub) : null);
}

function renderSummary(s: Summary): void {
  if (route().name !== 'summary') return;
  const w = s.workout;
  const prev = s.previous;
  const change = prev ? prev.currentVolume - prev.volume : null;
  const doneEx = s.exercises.filter((e) => e.logged.length);
  const skipped = s.exercises.filter((e) => !e.logged.length);
  app.replaceChildren(
    h(
      'header',
      { class: 'top' },
      h('div', { class: 'top-row' }, h('div', null, h('p', { class: 'eyebrow' }, shortDay(w.day)), h('h1', null, `${w.name} ${w.end ? 'done' : 'so far'}`)), h('a', { class: 'btn ghost small', href: '#/' }, 'Today')),
    ),
    h(
      'main',
      { class: 'pad-x' },
      h(
        'div',
        { class: 'tiles' },
        tile('Time', w.minutes !== null ? `${w.minutes} min` : '—', w.start ? new Date(w.start).toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' }) : undefined),
        tile('Sets', `${s.totals.sets}`, s.totals.plannedSets ? `of ${s.totals.plannedSets} planned` : undefined),
        tile('Volume', `${thousands(s.totals.volume)} kg`, `${s.totals.reps} reps`),
        tile('Records', String(s.totals.records), s.totals.records ? 'new bests' : 'none today'),
        tile('Between sets', s.totals.avgRest !== null ? mmss(s.totals.avgRest) : '—', s.totals.longestRest !== null ? `average · longest ${mmss(s.totals.longestRest)}` : 'average'),
      ),
      prev
        ? h(
            'p',
            { class: 'compare' },
            `Last time (${prev.samePlanDay ? '' : `${prev.name}, `}${shortDay(prev.day)}${prev.minutes !== null ? `, ${prev.minutes} min` : ''}): ${thousands(prev.volume)} kg on the ${prev.shared} exercise${prev.shared === 1 ? '' : 's'} you did both times, today ${thousands(prev.currentVolume)} kg. `,
            change !== null ? h('strong', { class: change >= 0 ? 'good-ink' : 'danger-ink' }, `${change >= 0 ? '+' : '−'}${thousands(Math.abs(change))} kg`) : null,
          )
        : h('p', { class: 'compare muted' }, 'Nothing earlier to compare with yet.'),
      ...doneEx.map((e) => {
        // The engine's call needs the whole session; a half-done exercise gets none.
        const finished = e.plannedSets === null || e.logged.length >= e.plannedSets;
        const next = e.next && finished ? VERDICT[e.next.kind] : null;
        const status = e.progress ? STATUS[e.progress.status] : null;
        return h(
          'section',
          { class: 'sum-ex' },
          h('div', { class: 'sum-head' }, h('strong', { dir: 'auto' }, e.name), e.plannedSets !== null ? h('span', { class: 'muted small' }, `${e.logged.length}/${e.plannedSets} sets`) : h('span', { class: 'badge' }, 'extra')),
          h('p', { class: 'sum-sets' }, e.logged.map((x) => `${x.weight === null ? 'BW' : n1(x.weight)}×${x.reps ?? '—'}`).join('  ·  ')),
          e.logged.some((x) => x.rest !== null)
            ? h('p', { class: 'muted small' }, `⏱ ${e.logged.map((x) => (x.rest === null ? '—' : mmss(x.rest))).join('  ·  ')}`, e.avgRest !== null ? `  (average ${mmss(e.avgRest)})` : '')
            : null,
          h(
            'div',
            { class: 'badges' },
            e.record ? h('span', { class: 'badge good' }, `★ New best ${e.record.label} (was ${e.record.before})`) : null,
            next && e.next ? h('span', { class: `badge ${next[1]}` }, `${next[0]} → ${e.next.nextLabel} × ${e.next.nextSets} sets next time`) : null,
            e.next && finished && e.next.setsReason ? h('span', { class: 'badge accent' }, e.next.setsReason) : null,
            !finished ? h('span', { class: 'badge warn' }, `Unfinished: ${e.logged.length} of ${e.plannedSets} sets`) : null,
            status ? h('span', { class: `badge ${status[1]}` }, status[0]) : null,
          ),
        );
      }),
      skipped.length ? h('p', { class: 'muted small skipped-list' }, h('strong', null, 'Not done: '), skipped.map((e) => e.name).join(', ')) : null,
      h('div', { class: 'row-buttons' }, h('a', { class: 'btn big', href: '#/' }, 'Back to today'), h('a', { class: 'btn big', href: '#/history' }, 'Past workouts'), h('a', { class: 'btn big', href: '#/strength' }, 'Strength score')),
    ),
  );
}

function renderHistory(list: Recent): void {
  if (route().name !== 'history') return;
  app.replaceChildren(
    h('header', { class: 'top' }, h('div', { class: 'top-row' }, h('h1', null, 'Past workouts'), h('a', { class: 'btn ghost small', href: '#/' }, 'Today'))),
    h(
      'main',
      { class: 'pad-x' },
      list.length
        ? h(
            'ul',
            { class: 'history' },
            ...list.map((w) =>
              h('li', null, h('a', { href: `#/summary/${w.num}` }, h('span', null, h('strong', null, w.name), h('span', { class: 'muted small' }, ` · ${shortDay(w.day)}`)), h('span', { class: 'muted small' }, `${w.sets} sets${w.minutes !== null ? ` · ${w.minutes} min` : ''}`))),
            ),
          )
        : h('p', { class: 'muted' }, 'Nothing yet.'),
    ),
  );
}

// ------------------------------------------------------------------ the timer bar

const bar = document.getElementById('timer') as HTMLElement;
// Built once per state (running, over, floating) and then only its numbers change, so a
// tap never lands on a button that was swapped out under the finger.
let barKey = '';
function renderTimer(): void {
  const r = restNow();
  bar.hidden = !r;
  document.body.classList.toggle('resting', !!r);
  if (!r) return void (barKey = '');
  const left = remaining();
  const over = left === 0;
  // Past the end it counts on, so the clock since the last set needs no second display.
  const late = over ? Math.max(0, Math.floor((Date.now() - r.endsAt) / 1000)) : 0;
  const out = floating();
  const key = `${over}|${out}`;
  if (key !== barKey) {
    barKey = key;
    bar.className = over ? 'over' : '';
    bar.replaceChildren(
      h('div', { class: 'timer-fill' }),
      h(
        'div',
        { class: 'timer-row' },
        h('button', { class: 'btn timer-btn', onclick: () => addRest(-30), 'aria-label': '30 seconds less' }, '−30'),
        h('div', { class: 'timer-mid', role: 'timer', 'aria-live': over ? 'assertive' : 'off' }, h('strong', { class: 'timer-time' }), h('span', { class: 'timer-label' })),
        h('button', { class: 'btn timer-btn', onclick: () => addRest(30), 'aria-label': '30 seconds more' }, '+30'),
        h('button', { class: 'btn timer-btn', onclick: () => endRest(), 'aria-label': over ? 'Dismiss the timer' : 'Skip rest' }, over ? 'Done' : 'Skip'),
        canFloat()
          ? h('button', { class: `btn timer-btn timer-float${out ? ' on' : ''}`, onclick: () => void floatTimer(), 'aria-label': out ? 'Bring the timer back into the app' : 'Float the timer over other apps', 'aria-pressed': String(out), title: 'Float over other apps' }, '⧉')
          : null,
      ),
    );
  }
  (bar.querySelector('.timer-fill') as HTMLElement).style.width = `${over ? 100 : ((r.total - left) / r.total) * 100}%`;
  const time = bar.querySelector('.timer-time') as HTMLElement;
  const label = bar.querySelector('.timer-label') as HTMLElement;
  const t = over ? `+${mmss(late)}` : mmss(left);
  const l = over ? `Rest over · ${r.label}` : r.label;
  if (time.textContent !== t) time.textContent = t;
  if (label.textContent !== l) label.textContent = l;
}
onRest(renderTimer);
renderTimer();

async function floatTimer(): Promise<void> {
  const wasOut = floating();
  if (!(await toggleFloat())) toast('This browser can’t float the timer', true);
  else if (!wasOut) toast('Timer floating — switch apps and it stays on screen');
  renderTimer();
}

// ------------------------------------------------------------------ start

window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  start();
});
document.addEventListener('pointerdown', unlockSound, { once: true });
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape' && confirming) {
    confirming = false;
    render();
  }
});
// The dock's height: the timer sits on it, and the page leaves room for both.
const dockSize = new ResizeObserver(() => syncDock());
function syncDock(): void {
  const d = document.getElementById('dock');
  document.body.classList.toggle('has-dock', !!d);
  document.body.style.setProperty('--dock-h', `${d?.offsetHeight ?? 0}px`);
}
new MutationObserver(() => {
  dockSize.disconnect();
  const d = document.getElementById('dock');
  if (d) dockSize.observe(d);
  syncDock();
}).observe(app, { childList: true });
// Past midnight with the app open: today moves on.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && localDay() !== date) {
    date = localDay();
    dayNum = undefined;
    if (route().name === 'today') start();
  }
});
window.addEventListener('storage', (ev) => {
  if (ev.key?.startsWith(queue.prefix) || ev.key === queue.savedKey) {
    queue.reload();
    if (route().name === 'today') render();
  }
});
client?.subscribeToConnectionState((s) => {
  const now = s.isWebSocketConnected;
  if (now !== online) {
    online = now;
    if (online) sendWaiting();
    if (route().name === 'today') render();
  }
});
if (import.meta.env.PROD && url && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/gym-worker.js').catch(() => toast('Offline reopening unavailable in this browser.', true));
}
start();
sendWaiting();

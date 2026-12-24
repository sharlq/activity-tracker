// رقيب's window. Plain JavaScript, no build step: served as is by the tracker.
// Every bit of data goes into the page as text through h(), never as HTML.
import {
  actionable, answeredToday, currentFocus, focusPattern, focusWindow, formDraft, gapDraft, gapKey, healthRoute, pastActivityPeriod, recentChoices, restLeft, sessionChange,
  nextOpenGap, plannedGapChoice, setDraft, splitGap, tabDrafts, targetTaskLink, targetTaskSuggestion, tickStep, workoutFocus, workoutProgress, workoutRoute,
} from './today.js';

// ------------------------------------------------------------------ helpers
const main = document.getElementById('main');
main.addEventListener('input', (event) => { event.target.dataset.edited = ''; });
const snackbar = document.getElementById('snackbar');
const drafts = tabDrafts(() => sessionStorage, 'raqib.drafts');

/** Phone entries take their category's colour, so a few minutes of social media stand out in the Phone lane. */
const PHONE_CLASS = { 'social media': 'ph-social', video: 'ph-video', news: 'ph-news' };

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (key === 'style' && typeof value === 'object') {
      for (const [prop, v] of Object.entries(value)) prop.startsWith('--') ? el.style.setProperty(prop, v) : (el.style[prop] = v);
    }
    else if (key === 'value') el.value = value;
    else if (key === 'checked') el.checked = Boolean(value);
    else el.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

let snackTimer;
function say(message, error = false) {
  snackbar.textContent = message;
  snackbar.className = `show${error ? ' error' : ''}`;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => (snackbar.className = ''), error ? 5000 : 2200);
}

/**
 * Runs `fn` at most once at a time: a second Enter or click while the first save is
 * still on its way is ignored, so one answer is never saved twice.
 */
function oneAtATime(fn) {
  let busy = false;
  return async (...args) => {
    if (busy) return;
    busy = true;
    try {
      return await fn(...args);
    } finally {
      busy = false;
    }
  };
}

class SignedOut extends Error {}

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(`/v1/ui${path}`, {
    method,
    headers: { 'x-raqib': '1', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401) throw new SignedOut();
  if (!response.ok) {
    let message = `Something went wrong (HTTP ${response.status})`;
    try {
      message = (await response.json()).error ?? message;
    } catch {}
    throw Object.assign(new Error(message[0].toUpperCase() + message.slice(1)), { status: response.status });
  }
  return response.status === 204 ? null : response.json();
}

// Line icons from the Raqib design system: 24px grid, 1.75px stroke, currentColor.
// Static markup written here, never data, so building them from a string is safe.
const ICONS = {
  down: '<path d="m6 9 6 6 6-6"/>',
  pencil: '<path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.8 1.8M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.8-1.8"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
  today: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  morning: '<path d="M3.5 18.5h17M7 18.5a5 5 0 0 1 10 0M12 5.5V8M5.4 10.2l1.7 1.3M18.6 10.2l-1.7 1.3"/>',
  evening: '<path d="M19 14.6A7.6 7.6 0 1 1 9.4 5a6 6 0 0 0 9.6 9.6z"/>',
  reminders: '<path d="M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.8H5zM10 20.6a2.1 2.1 0 0 0 4 0"/>',
  reports: '<path d="M5 19.5V10M10 19.5V5M15 19.5v-7M20 19.5V15"/>',
  projects: '<rect x="3.5" y="7.5" width="17" height="12" rx="2.5"/><path d="M9 7.5V5.8a1.3 1.3 0 0 1 1.3-1.3h3.4A1.3 1.3 0 0 1 15 5.8v1.7M7 14h6"/>',
  settings: '<path d="M4.5 7.5h9M18.5 7.5h1M4.5 16.5h3M12.5 16.5h7"/><circle cx="16" cy="7.5" r="2.3"/><circle cx="10" cy="16.5" r="2.3"/>',
  left: '<path d="M14.5 6l-6 6 6 6"/>',
  right: '<path d="M9.5 6l6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  pin: '<path d="M8 3h8m-7 0-1 8-3 3v1h14v-1l-3-3-1-8m-3 12v6"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
  shield: '<path d="M12 3.5l7 2.6v5.6c0 4.4-3 7.4-7 8.8-4-1.4-7-4.4-7-8.8V6.1z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
  pill: '<path d="M10.6 4.6a4.9 4.9 0 0 1 6.9 6.9l-6 6a4.9 4.9 0 0 1-6.9-6.9z"/><path d="M7.6 7.6l8.8 8.8"/>',
  drop: '<path d="M12 3.5s6 6.3 6 10.5a6 6 0 0 1-12 0c0-4.2 6-10.5 6-10.5z"/>',
  shower: '<path d="M5.5 20.5V8a4.5 4.5 0 0 1 9 0M10.5 8h8l-1 3h-6z"/><path d="M12 14.5v1M15 14.5v1M18 14.5v1M13.5 18v1M16.5 18v1"/>',
  towel: '<rect x="5.5" y="4.5" width="13" height="15" rx="2"/><path d="M5.5 8.5h13M9 13h6M9 16h6"/>',
  arrowin: '<path d="M4.5 12h11M11.5 7.5l4.5 4.5-4.5 4.5M19.5 4.5v15"/>',
  sleep: '<path d="M18 14.8A7 7 0 1 1 9.2 6a5.6 5.6 0 0 0 8.8 8.8z"/><path d="M15 4h3.5L15 7.5h3.5"/>',
  bed: '<path d="M3.5 18.5v-11M3.5 15.5h17v3M20.5 15.5v-3a2.5 2.5 0 0 0-2.5-2.5h-8v5.5"/><circle cx="7" cy="12" r="1.8"/>',
  routine: '<path d="M10 3.5h4M12 3.5v2"/><circle cx="12" cy="13.5" r="7"/><path d="M12 10v3.5l2.5 1.5"/>',
  meal: '<path d="M7 3.5v7a2 2 0 0 0 2 2v8M7 3.5v4.5M11 3.5V8a2 2 0 0 1-2 2M16.5 20.5v-17c-1.8 1-3 3.3-3 6.5 0 2.6 1.2 3.5 3 3.5"/>',
  errand: '<path d="M13.5 4.5h4.5v15h-4.5M4.5 12h10M10.5 8l4 4-4 4"/>',
  exercise: '<path d="M6.5 8v8M17.5 8v8M3.5 10v4M20.5 10v4M6.5 12h11"/>',
  commute: '<rect x="5" y="4.5" width="14" height="12" rx="3"/><path d="M5 11.5h14M8 19.5l1.5-3M16 19.5l-1.5-3"/>',
  social: '<circle cx="9" cy="8" r="3"/><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0"/><circle cx="17" cy="9.5" r="2.3"/><path d="M15.6 14.6a4.6 4.6 0 0 1 5 4.9"/>',
  prayer: '<path d="M5.5 20.5h13M7.5 20.5V10.5a4.5 4.5 0 0 1 9 0v10"/><path d="M12 3.5v2"/>',
  rest: '<path d="M4 17.5h16M6 17.5V12a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v5.5M4 20v-2.5M20 20v-2.5"/>',
  chores: '<path d="M14.5 3.5l-2 8M8 11.5h9l1.5 9h-12z"/>',
  health: '<path d="M12 19.5s-7.5-4.4-7.5-10a4.2 4.2 0 0 1 7.5-2.6 4.2 4.2 0 0 1 7.5 2.6c0 5.6-7.5 10-7.5 10z"/><path d="M7.5 12h2.5l1.5-2.5 2 4 1.5-1.5h1.5"/>',
  scale: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M9 9.5a4 4 0 0 1 6 0M12 9.5l1-1.5"/>',
  phone: '<rect x="7" y="3.5" width="10" height="17" rx="2.5"/><path d="M11 17.5h2"/>',
  music: '<path d="M9 18V6.5l10-2v11.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  plan: '<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4M8 14h3M8 17h6"/>',
  more: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
};
function icon(name, cls = 'ic') {
  const box = document.createElement('span');
  box.innerHTML = `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] ?? ''}</svg>`;
  return box.firstChild;
}

const pad = (n) => String(n).padStart(2, '0');
const clock = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const span = (a, b) => `${clock(a)}–${clock(b)}`;
function duration(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return ms > 0 ? '<1m' : '0m';
  const hours = Math.floor(minutes / 60);
  return hours === 0 ? `${minutes}m` : `${hours}h ${pad(minutes % 60)}m`;
}
const dayKey = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const parseDay = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};
const shiftDay = (key, days) => {
  const d = new Date(parseDay(key));
  d.setDate(d.getDate() + days);
  return dayKey(d.getTime());
};
const longDate = (key) =>
  new Date(parseDay(key)).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
const today = () => dayKey(Date.now());

/** Clock time on a given day, as ms. */
function onDay(key, hhmm) {
  const [hh, mm] = hhmm.split(':').map(Number);
  const d = new Date(parseDay(key));
  d.setHours(hh, mm, 0, 0);
  return d.getTime();
}

// Category colours are theme tokens in style.css, so light and dark each get their own value.
const COLORS = {
  work: 'var(--cat-work)', learning: 'var(--cat-learning)', debate: 'var(--cat-debate)', 'social media': 'var(--cat-social)', video: 'var(--cat-video)',
  news: 'var(--cat-news)', gaming: 'var(--cat-gaming)', 'game launcher': 'var(--cat-launcher)', messaging: 'var(--cat-messaging)', meeting: 'var(--cat-meeting)', entertainment: 'var(--cat-entertainment)', other: 'var(--cat-other)', idle: 'var(--cat-idle)',
};
const FOCUS = new Set(['work', 'learning', 'debate']);
const DISTRACTION = new Set(['social media', 'video', 'news', 'gaming', 'game launcher']);
const SOUND_COLOR = 'var(--cat-audio)';
/** Screen categories have their own colour; anything you logged yourself is drawn as "logged". */
const colorOf = (category) => COLORS[category] ?? (category ? 'var(--cat-logged)' : 'var(--cat-other)');
const kindOf = (category) => (FOCUS.has(category) ? 'Focus' : DISTRACTION.has(category) ? 'Distraction' : COLORS[category] ? 'Neutral' : 'Logged');
const cap = (text) => (text ? text[0].toUpperCase() + text.slice(1) : text);
const swatch = (category) => h('i', { class: `dot${COLORS[category] ? '' : ' logged'}`, style: COLORS[category] ? { background: COLORS[category] } : {} });

/** Quick answers for a gap: the label to log, the category it goes under, and its icon. */
const QUICK = [
  ['Sleep', 'sleep', 'sleep'], ['In bed', 'in bed', 'bed'], ['Sleep routine', 'sleep routine', 'routine'], ['Pre shower', 'pre shower', 'drop'], ['Shower', 'shower', 'shower'], ['Post shower', 'post shower', 'towel'], ['Meal', 'meal', 'meal'], ['Out / errands', 'errand', 'errand'], ['Exercise', 'exercise', 'exercise'], ['Commute', 'commute', 'commute'],
  ['With people', 'social', 'social'], ['Prayer', 'prayer', 'prayer'], ['Rest', 'rest', 'rest'], ['Entertainment', 'entertainment', 'music'], ['Chores', 'chores', 'chores'], ['On my phone', 'social media', 'phone'],
];

/** The date and earlier/later arrows in the title bar, for pages that are about one day. */
function setTopnav(key, base) {
  const nav = document.getElementById('topnav');
  if (!key) return nav.replaceChildren();
  const isToday = key === today();
  nav.replaceChildren(...[
    h('a', { class: 'btn ghost icon sm', href: `${base}/${shiftDay(key, -1)}`, 'aria-label': 'Earlier day', title: 'Earlier day' }, icon('left')),
    h('time', { class: 'd', datetime: key, title: longDate(key) },
      h('span', { class: 'date-full' }, longDate(key)),
      h('span', { class: 'date-short' }, new Date(parseDay(key)).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' }))),
    isToday
      ? h('span', { class: 'btn ghost icon sm', 'aria-disabled': 'true', style: { opacity: 0.35 } }, icon('right'))
      : h('a', { class: 'btn ghost icon sm', href: `${base}/${shiftDay(key, 1)}`, 'aria-label': 'Later day', title: 'Later day' }, icon('right')),
    isToday ? null : h('a', { class: 'btn sm', href: base, style: { marginLeft: '6px' } }, 'Today'),
  ].filter(Boolean));
}

// ------------------------------------------------------------------ pieces

function stat(label, value, sub, cls = '') {
  return h('div', { class: `stat ${cls}` }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
}

function card(title, note, ...body) {
  return h('section', { class: 'card' }, h('header', {}, h('h2', {}, title), note ? h('p', {}, note) : null), ...body);
}

function bars(items, colorFor) {
  if (items.length === 0) return h('p', { class: 'empty' }, 'Nothing yet.');
  const max = Math.max(...items.map((i) => i.ms));
  return h(
    'div',
    { class: 'bars' },
    items.map((item) =>
      h(
        'div',
        { class: 'item' },
        h('i', { style: { background: colorFor(item) } }),
        h('span', { class: 'name', title: item.name }, item.name),
        h('div', { class: 'track' }, h('div', { class: 'fill', style: { width: `${(item.ms / max) * 100}%`, background: colorFor(item) } })),
        h('span', { class: 'ms' }, duration(item.ms)),
      ),
    ),
  );
}

// The day's timeline: hover any bar for details; zoom with the wheel, by dragging
// across a stretch, by clicking a bar, or with the buttons. The zoom is kept per
// day, so it survives the page refreshing itself.
const zoomByDay = new Map();
const MIN_SPAN = 10 * 60000;
let tip;

function showTip(event, info) {
  tip ??= document.body.appendChild(h('div', { class: 'tip', role: 'tooltip' }));
  // replaceChildren would print a skipped part as the word "null", so drop those first.
  tip.replaceChildren(...[
    info.kind ? h('div', { class: 'tip-kind' }, info.swatch ?? null, info.kind) : null,
    h('strong', {}, info.heading),
    ...info.lines.filter(Boolean).map((line) => h('div', {}, line)),
    info.when ? h('div', { class: 'tip-when' }, h('span', {}, info.when[0]), h('b', {}, info.when[1])) : null,
    info.hint ? h('div', { class: 'tip-hint' }, info.hint) : null,
  ].filter(Boolean));
  tip.classList.add('show');
  moveTip(event);
}
function moveTip(event) {
  if (!tip) return;
  const pad = 14;
  const { innerWidth, innerHeight } = window;
  const box = tip.getBoundingClientRect();
  let x = event.clientX + pad;
  let y = event.clientY + pad;
  if (x + box.width > innerWidth - 8) x = event.clientX - box.width - pad;
  if (y + box.height > innerHeight - 8) y = event.clientY - box.height - pad;
  tip.style.left = `${Math.max(8, x)}px`;
  tip.style.top = `${Math.max(8, y)}px`;
}
function hideTip() {
  tip?.classList.remove('show');
  tipFor = null;
}
/** Phones and tablets: no hover, so a tap shows the tooltip and a second tap acts. */
const touchOnly = matchMedia('(hover: none)').matches;
let tipFor = null;
if (touchOnly) {
  document.addEventListener('click', (e) => {
    if (tipFor && !e.target.closest?.('.tl-lanes')) hideTip();
  });
  window.addEventListener('scroll', () => tipFor && hideTip(), { passive: true });
}

// Use the same times and descriptions as the chart. Render a page at a time:
// a busy day may have thousands of short windows.
function activityList(day, items, activate) {
  const rows = items.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const size = 20;
  let page = 0;
  const list = h('ol', { class: 'activity-rows' });
  const summary = h('summary', {}, 'Activity list · ' + rows.length);
  const previous = h('button', { class: 'btn sm', onclick: () => move(-1) }, 'Previous');
  const next = h('button', { class: 'btn sm', onclick: () => move(1) }, 'Next');
  const count = h('span', { class: 'hint', role: 'status' });
  const gaps = h('input', { type: 'checkbox', onchange: () => { page = 0; draw(); } });
  const panel = h('details', { class: 'activity-list', 'data-date': day.date },
    summary,
    h('div', { class: 'row' }, day.gaps.length ? h('label', {}, gaps, ' Gaps only') : null, count),
    list, h('div', { class: 'row' }, previous, next));
  function move(delta) {
    page += delta;
    draw();
    list.querySelector('button')?.focus();
  }
  function draw() {
    const all = gaps.checked ? rows.filter((item) => item.gap) : rows;
    const first = page * size;
    list.start = first + 1;
    previous.hidden = next.hidden = all.length <= size;
    previous.disabled = page === 0;
    next.disabled = first + size >= all.length;
    count.textContent = all.length ? `${first + 1}–${Math.min(first + size, all.length)} of ${all.length}` : 'No activity yet';
    list.replaceChildren(...all.slice(first, first + size).map((item) => {
      const { heading, kind, lines, when } = item.info;
      const action = item.gap ? 'Log gap' : 'Zoom in';
      const button = h('button', { class: 'btn sm', 'aria-label': [action, heading, ...when].join(' · '),
        onclick: () => activate(item, button, gaps.checked) }, action);
      return h('li', {},
        h('div', { class: 'num' }, when[0], h('div', { class: 'hint' }, when[1])),
        h('div', {}, h('strong', { dir: 'auto' }, heading), h('div', { class: 'hint' }, [kind, ...lines].filter(Boolean).join(' · '))),
        button);
    }));
  }
  panel.addEventListener('toggle', () => { if (panel.open && !list.childElementCount) draw(); });
  panel.returnToTime = (time, gapsOnly) => {
    for (let p = panel; p; p = p.parentElement) if (p.tagName === 'DETAILS') p.open = true;
    gaps.checked = gapsOnly && !!day.gaps.length;
    const all = gaps.checked ? rows.filter((item) => item.gap) : rows;
    let index = all.findIndex((item) => item.start === time && item.lane === 'you');
    if (index < 0) index = all.findIndex((item) => item.start >= time);
    if (index < 0) index = Math.max(0, all.length - 1);
    page = Math.floor(index / size);
    draw();
    (list.children[index % size]?.querySelector('button') ?? summary).focus();
  };
  return panel;
}

function timelineCard(day, revealGap) {
  const full = { from: day.from, to: day.to };
  const view = zoomByDay.get(day.date) ?? { ...full };
  const { report } = day;

  // Everything that can be drawn, by lane.
  const when = (start, end) => [span(start, end), duration(end - start)];
  const items = [
    ...report.timeline.map((b) => ({
      lane: 'screen', start: b.start, end: b.end, color: b.category === 'idle' ? null : colorOf(b.category), cls: b.category === 'idle' ? 'idle' : null,
      info: b.category === 'idle'
        ? { kind: 'Neutral · Idle', heading: 'Idle', lines: [b.detail !== 'idle' ? `${b.detail} on screen` : 'No input'], when: when(b.start, b.end), hint: 'Click to zoom in' }
        : { kind: `${kindOf(b.category)} · ${b.category}`, swatch: swatch(b.category), heading: b.detail !== b.category ? b.detail : b.category, lines: [], when: when(b.start, b.end), hint: 'Click to zoom in' },
    })),
    ...report.multitasking.blocks.map((b) => ({
      lane: 'sound', start: b.start, end: b.end, color: SOUND_COLOR,
      info: { kind: 'Playing', swatch: h('i', { class: 'dot', style: { background: SOUND_COLOR } }), heading: b.source, lines: [b.title], when: when(b.start, b.end), hint: 'Click to zoom in' },
    })),
    ...day.gaps.map((g) => ({
      lane: 'you', start: g.start, end: g.end, gap: g, cls: 'gap', label: 'Not logged',
      info: { kind: 'Away', swatch: h('i', { class: 'dot dot-gap' }), heading: 'Not logged yet', lines: [g.kind === 'idle' ? `PC on but untouched${g.onScreen ? ` (${g.onScreen} on screen)` : ''}` : 'PC off, asleep, or locked'], when: [span(g.start, g.end), duration(g.ms)], hint: 'Click to log it' },
    })),
    // Phone use runs alongside everything else, so it gets its own lane under "Logged".
    ...report.entries.map((e) => ({
      lane: e.phone ? 'phone' : 'you', start: e.start, end: e.end, cls: e.phone ? `logged${PHONE_CLASS[e.category] ? ` ${PHONE_CLASS[e.category]}` : ''}` : 'logged', label: e.label,
      info: { kind: `Logged${e.category ? ` · ${e.category}` : ''}`, swatch: h('i', { class: 'dot logged' }), heading: e.label, lines: [], when: when(e.start, e.end), hint: 'Logged by you · click to zoom in' },
    })),
    ...day.planComparison.blocks.map((o) => ({
      lane: 'plan', start: o.block.start, end: o.block.end, cls: `plan ${o.status}`, vars: { '--c': STATUS_COLOR[o.status] }, label: o.block.label,
      info: {
        kind: `Planned${o.block.category ? ` · ${planCategoryName(o.block.category)}` : ''} · ${STATUS[o.status][0]}`,
        swatch: h('i', { class: 'dot', style: { background: STATUS_COLOR[o.status] } }),
        heading: o.block.label,
        lines: [
          o.elapsedMs ? `${duration(o.keptMs)} of ${duration(o.elapsedMs)} so far as planned` : null,
          o.actual.length ? `Did: ${o.actual.slice(0, 3).map((a) => `${a.name} ${duration(a.ms)}`).join(', ')}` : null,
        ],
        when: when(o.block.start, o.block.end),
        hint: 'Click to zoom in',
      },
    })),
  ];

  const lanesBox = h('div', { class: 'timeline tl-lanes' });
  const axis = h('div', { class: 'axis' });
  const range = h('span', { class: 'hint' });
  const selection = h('div', { class: 'tl-select' });

  const setView = (from, to) => {
    let span_ = Math.max(MIN_SPAN, Math.min(to - from, full.to - full.from));
    let start = Math.max(full.from, Math.min(from, full.to - span_));
    view.from = start;
    view.to = start + span_;
    if (view.from === full.from && view.to === full.to) zoomByDay.delete(day.date);
    else zoomByDay.set(day.date, view);
    draw();
  };
  const zoomBy = (factor, at = (view.from + view.to) / 2) => {
    const span_ = (view.to - view.from) * factor;
    const share = (at - view.from) / (view.to - view.from);
    setView(at - span_ * share, at - span_ * share + span_);
  };
  const pan = (share) => {
    const shift = (view.to - view.from) * share;
    setView(view.from + shift, view.to + shift);
  };

  function activate(item, source, gapsOnly) {
    hideTip();
    if (!item.gap) {
      const pad = Math.max((item.end - item.start) * 0.25, 5 * 60000);
      setView(item.start - pad, item.end + pad);
      if (source) {
        lanesBox.tabIndex = -1;
        lanesBox.setAttribute('aria-label', 'Zoomed to ' + item.info.when.join(' · '));
        lanesBox.focus();
        lanesBox.onkeydown = (e) => { if (e.key === 'Escape') source.focus(); };
      }
      return;
    }
    revealGap?.(item.gap);
    const target = main.querySelector(`[data-gap="${item.start}"]`);
    if (!target) return;
    const section = target.closest('.daily-fold');
    if (section) section.open = true;
    target.resumeGap();
    if (source) {
      target.querySelector('.return-to-list')?.remove();
      target.append(h('button', { class: 'btn sm return-to-list', onclick: () => source.focus() }, 'Back to activity list'));
      target.onkeydown = (e) => { if (e.key === 'Escape') source.focus(); };
      target.afterLog = () => main.querySelector(`.activity-list[data-date="${day.date}"]`)?.returnToTime(item.start, gapsOnly);
    }
    target.scrollIntoView({ behavior: source ? 'instant' : 'smooth', block: 'center' });
    target.querySelector('input[type=text]')?.focus({ preventScroll: true });
    target.classList.add('flash');
    setTimeout(() => target.classList.remove('flash'), 1200);
  }

  function draw() {
    const total = view.to - view.from;
    const width = axis.clientWidth || 800;
    const pos = (start, end) => ({ left: `${((Math.max(start, view.from) - view.from) / total) * 100}%`, width: `${((Math.min(end, view.to) - Math.max(start, view.from)) / total) * 100}%` });
    const lane = (key) =>
      items
        .filter((i) => i.lane === key && i.end > view.from && i.start < view.to)
        .map((item) => {
          const px = ((Math.min(item.end, view.to) - Math.max(item.start, view.from)) / total) * width;
          return h(
            'div',
            {
              class: `bar${item.cls ? ` ${item.cls}` : ''}`,
              style: { ...pos(item.start, item.end), ...(item.color ? { background: item.color } : {}), ...(item.vars ?? {}) },
              onmouseenter: (e) => showTip(e, item.info),
              onmousemove: moveTip,
              onmouseleave: hideTip,
              onclick: (e) => {
                if (e.detail > 1) return;
                if (touchOnly && tipFor !== item) {
                  showTip(e, { ...item.info, hint: item.gap ? 'Tap again to log it' : 'Tap again to zoom in' });
                  tipFor = item;
                  return;
                }
                activate(item);
              },
            },
            item.label && px > 56 ? h('span', { class: 'bar-label' }, item.label) : null,
          );
        });

    const now = day.now >= view.from && day.now < view.to ? h('div', { class: 'bar now', style: { left: pos(day.now, day.now).left } }) : null;
    // Job hours: a shaded band behind every lane, and a labelled strip above them.
    const job = day.job && day.job.end > view.from && day.job.start < view.to ? day.job : null;
    const band = () => (job ? h('div', { class: 'job-band', style: pos(job.start, job.end) }) : null);
    const jobInfo = job && { kind: 'Job', swatch: h('i', { class: 'dot dot-job' }), heading: 'Job hours', lines: ['Change them in Settings'], when: when(job.start, job.end) };
    lanesBox.replaceChildren(
      ...(day.job
        ? [h('span', { class: 'lane-name' }, 'Job'), h('div', { class: 'lane job-lane' },
            job ? h('div', { class: 'job-strip', style: pos(job.start, job.end), onmouseenter: (e) => showTip(e, jobInfo), onmousemove: moveTip, onmouseleave: hideTip },
              ((Math.min(job.end, view.to) - Math.max(job.start, view.from)) / total) * width > 110 ? h('span', {}, `Job · ${span(job.start, job.end)}`) : null) : null,
            now?.cloneNode())]
        : []),
      ...(day.plan.length ? [h('span', { class: 'lane-name' }, 'Plan'), h('div', { class: 'lane plan-lane' }, band(), lane('plan'), now?.cloneNode())] : []),
      h('span', { class: 'lane-name' }, 'On screen'), h('div', { class: 'lane' }, band(), lane('screen'), now),
      h('span', { class: 'lane-name' }, 'Playing'), h('div', { class: 'lane thin' }, band(), lane('sound'), now?.cloneNode()),
      h('span', { class: 'lane-name' }, 'Logged'), h('div', { class: 'lane' }, band(), lane('you'), now?.cloneNode()),
      ...(report.entries.some((e) => e.phone) ? [h('span', { class: 'lane-name' }, 'Phone'), h('div', { class: 'lane phone-lane' }, band(), lane('phone'), now?.cloneNode())] : []),
      selection,
    );

    const step = tickStep(total, width);
    const ticks = [];
    const first = new Date(view.from);
    first.setMinutes(0, 0, 0);
    for (let t = first.getTime(); t <= view.to; t += step) {
      if (t < view.from) continue;
      ticks.push(h('span', { style: { left: `${((t - view.from) / total) * 100}%` } }, clock(t)));
    }
    axis.replaceChildren(...ticks);
    const zoomed = view.from !== full.from || view.to !== full.to;
    range.textContent = zoomed ? `Showing ${span(view.from, view.to)} (${duration(total)})` : touchOnly ? 'Whole day · tap a bar to see what it was' : 'Whole day · scroll to zoom, or drag across the bars';
    for (const b of controls.querySelectorAll('[data-zoomed]')) b.disabled = !zoomed;
  }

  // Wheel: zoom around the pointer. Drag: pick a stretch to zoom into.
  lanesBox.addEventListener('wheel', (e) => {
    const rect = lanesBox.querySelector('.lane').getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right) return;
    e.preventDefault();
    hideTip();
    const at = view.from + ((e.clientX - rect.left) / rect.width) * (view.to - view.from);
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) pan(e.deltaX > 0 ? 0.15 : -0.15);
    else zoomBy(e.deltaY < 0 ? 0.75 : 1 / 0.75, at);
  }, { passive: false });

  let drag = null;
  lanesBox.addEventListener('mousedown', (e) => {
    const rect = lanesBox.querySelector('.lane')?.getBoundingClientRect();
    if (!rect || e.button !== 0 || e.clientX < rect.left || e.clientX > rect.right) return;
    drag = { x: e.clientX, rect, moved: false };
    e.preventDefault();
  });
  const onMove = (e) => {
    if (!lanesBox.isConnected) return cleanup();
    if (!drag) return;
    const x = Math.max(drag.rect.left, Math.min(e.clientX, drag.rect.right));
    if (Math.abs(x - drag.x) < 4) return;
    drag.moved = true;
    hideTip();
    selection.style.display = 'block';
    selection.style.left = `${Math.min(x, drag.x) - lanesBox.getBoundingClientRect().left}px`;
    selection.style.width = `${Math.abs(x - drag.x)}px`;
    drag.to = x;
  };
  const onUp = () => {
    if (!lanesBox.isConnected) return cleanup();
    if (!drag) return;
    const d = drag;
    drag = null;
    selection.style.display = 'none';
    if (!d.moved || d.to === undefined) return;
    const at = (x) => view.from + ((x - d.rect.left) / d.rect.width) * (view.to - view.from);
    setView(at(Math.min(d.x, d.to)), at(Math.max(d.x, d.to)));
    // The click that ends a drag mustn't also zoom into the bar under it.
    window.addEventListener('click', (e) => e.stopPropagation(), { capture: true, once: true });
  };
  // The page redraws itself; listeners from a timeline that's gone remove themselves.
  const resize = new ResizeObserver(() => (lanesBox.isConnected ? draw() : cleanup()));
  function cleanup() {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    resize.disconnect();
  }
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  lanesBox.addEventListener('dblclick', () => setView(full.from, full.to));

  const activity = items.filter((i) => i.lane !== 'you' || !i.gap);
  const fit = () => {
    if (activity.length === 0) return;
    const start = Math.min(...activity.map((i) => i.start));
    const end = Math.max(...activity.map((i) => i.end), Math.min(day.now, day.to));
    const padMs = (end - start) * 0.03;
    setView(start - padMs, end + padMs);
  };
  const controls = h(
    'div',
    { class: 'row tl-controls' },
    h('button', { class: 'btn icon', title: 'Earlier', 'aria-label': 'Earlier', 'data-zoomed': '', onclick: () => pan(-0.5) }, icon('left')),
    h('button', { class: 'btn icon', title: 'Zoom out', 'aria-label': 'Zoom out', 'data-zoomed': '', onclick: () => zoomBy(2) }, icon('minus')),
    h('button', { class: 'btn icon', title: 'Zoom in', 'aria-label': 'Zoom in', onclick: () => zoomBy(0.5) }, icon('plus')),
    h('button', { class: 'btn icon', title: 'Later', 'aria-label': 'Later', 'data-zoomed': '', onclick: () => pan(0.5) }, icon('right')),
    h('button', { class: 'btn', onclick: fit }, 'Fit to activity'),
    h('button', { class: 'btn', 'data-zoomed': '', onclick: () => setView(full.from, full.to) }, 'Whole day'),
  );

  const used = [...new Set(report.timeline.map((b) => b.category))];
  const events = items.slice();
  if (day.job) events.push({ ...day.job, lane: 'job', info: { heading: 'Job hours', kind: 'Job', lines: ['Change in Settings'], when: when(day.job.start, day.job.end) } });
  const body = card(
    'Your day',
    null,
    h('div', { class: 'tl-head' }, range, controls),
    lanesBox,
    h('div', { class: 'axis-row' }, axis),
    h(
      'div',
      { class: 'legend' },
      used.map((c) => h('span', {}, swatch(c), cap(c))),
      report.multitasking.blocks.length ? h('span', {}, h('i', { class: 'dot', style: { background: SOUND_COLOR } }), 'Playing') : null,
      report.entries.length ? h('span', {}, h('i', { class: 'dot logged' }), 'Logged') : null,
      day.gaps.length ? h('span', {}, h('i', { class: 'dot dot-gap' }), 'Not logged yet') : null,
      day.job ? h('span', {}, h('i', { class: 'dot dot-job' }), 'Job hours') : null,
      day.plan.length ? h('span', {}, h('i', { class: 'dot dot-plan' }), 'Planned') : null,
    ),
    activityList(day, events, activate),
  );
  draw();
  resize.observe(lanesBox);
  return body;
}

// What was up on the screens without the focus, beside what you were doing.
function screensCard(day) {
  const o = day.report.otherScreens;
  if (!o || o.top.length === 0) return null;
  const label = (i) => (i.title && i.title.toLowerCase() !== i.name.toLowerCase() ? `${i.name}: ${i.title}` : i.name);
  return card(
    'Other screens',
    `${o.screens} screen${o.screens === 1 ? '' : 's'} beside the one in use`,
    h('p', { class: 'hint' }, "What was on top of each screen you weren't typing on. It doesn't count toward active time: it shows what you kept up beside your work."),
    o.byScreen.map((s) => [
      h('h3', { style: { margin: '14px 0 8px' } }, `Screen ${s.screen} · ${duration(s.ms)}`),
      bars(s.top.map((i) => ({ ...i, name: label(i) })), (i) => colorOf(i.category)),
    ]),
    o.pairs.length
      ? [
          h('h3', { style: { margin: '16px 0 8px' } }, 'Most often side by side'),
          h(
            'div',
            { class: 'pairs' },
            o.pairs.slice(0, 6).map((p) =>
              h(
                'div',
                { class: 'pair' },
                h('span', {}, swatch(p.category), h('span', { class: 'plus' }, '+'), swatch(p.visibleCategory), ` ${p.doing} + ${p.visible}`),
                h('span', { class: 'time' }, duration(p.ms)),
              ),
            ),
          ),
        ]
      : null,
    o.whileIdle.length
      ? [
          h('h3', { style: { margin: '16px 0 8px' } }, 'Up while the PC sat idle'),
          h('p', { class: 'hint' }, 'Reading or watching, or away: what was open on the other screens while nothing was touched.'),
          bars(o.whileIdle.slice(0, 5).map((i) => ({ ...i, name: label(i) })), (i) => colorOf(i.category)),
        ]
      : null,
  );
}

function multitaskCard(day) {
  const m = day.report.multitasking;
  const phone = m.phone ?? { ms: 0, whileActiveMs: 0, whilePcIdleMs: 0, pairs: [] };
  if (m.listeningMs === 0 && phone.ms === 0) {
    return card('Multitasking', null, h('p', { class: 'empty' }, 'No background sound or phone use recorded. Music, podcasts, and videos playing while you do something else, and phone time you log while at the PC, show up here.'));
  }
  const pairList = (pairs) =>
    h(
      'div',
      { class: 'pairs' },
      pairs.slice(0, 6).map((p) =>
        h(
          'div',
          { class: 'pair' },
          h('span', {}, swatch(p.category), h('span', { class: 'plus' }, '+'), ` ${p.doing} + ${p.listening}`),
          h('span', { class: 'time' }, duration(p.ms)),
        ),
      ),
    );
  const phoneSection = phone.ms
    ? [
        h('h3', { style: { margin: '16px 0 8px' } }, `On the phone at the PC: ${duration(phone.whileActiveMs)}`),
        h('p', { class: 'hint' }, `${duration(phone.ms)} of phone time logged: ${duration(phone.whileActiveMs)} while you were active on the PC, ${duration(phone.whilePcIdleMs)} while it sat idle.`),
        phone.pairs.length ? pairList(phone.pairs) : null,
      ]
    : null;
  if (m.listeningMs === 0) return card('Multitasking', `${duration(phone.whileActiveMs)} on the phone while at the PC`, phoneSection);
  // Every song, video, or call, across sources, longest first.
  const played = m.bySource
    .flatMap((s) => (s.titles ?? []).map((t) => ({ ...t, source: s.name })))
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 8);
  return card(
    'Multitasking',
    `${duration(m.listeningMs)} with sound playing`,
    h('p', { class: 'hint' }, `${duration(m.whileActiveMs)} of it while you were doing something else, ${duration(m.whileIdleMs)} while away from the keyboard.`),
    h('h3', { style: { margin: '14px 0 8px' } }, 'Listening to'),
    bars(m.bySource.slice(0, 6).map((s) => ({ ...s, name: s.title ? `${s.name} · ${s.title}` : s.name })), () => SOUND_COLOR),
    played.length
      ? [
          h('h3', { style: { margin: '16px 0 8px' } }, 'What played'),
          h(
            'div',
            { class: 'pairs' },
            played.map((t) =>
              h(
                'div',
                { class: 'pair' },
                h('span', { dir: 'auto' }, h('i', { class: 'dot', style: { background: SOUND_COLOR } }), ` ${t.name}`, h('small', { class: 'hint' }, ` · ${t.source}`)),
                h('span', { class: 'time' }, duration(t.ms)),
              ),
            ),
          ),
        ]
      : null,
    phoneSection,
    m.pairs.length
      ? [
          h('h3', { style: { margin: '16px 0 8px' } }, 'Most often together'),
          h(
            'div',
            { class: 'pairs' },
            m.pairs.slice(0, 6).map((p) =>
              h(
                'div',
                { class: 'pair' },
                h('span', { dir: 'auto' }, swatch(p.category), h('span', { class: 'plus' }, '+'), h('i', { class: 'dot', style: { background: SOUND_COLOR } }), ` ${p.doing} + ${p.listening}${p.listeningTitle ? ` (${p.listeningTitle})` : ''}`),
                h('span', { class: 'time' }, duration(p.ms)),
              ),
            ),
          ),
        ]
      : null,
  );
}

function categoriesCard(day) {
  const items = day.report.totals.map((t) => ({ name: t.category, ms: t.ms }));
  const neutral = day.report.totals.filter((t) => !FOCUS.has(t.category) && !DISTRACTION.has(t.category) && t.category !== 'idle').reduce((s, t) => s + t.ms, 0);
  const parts = [['Focus', day.focusMs, 'var(--cat-work)'], ['Distraction', day.distractionMs, 'var(--cat-video)'], ['Neutral', neutral, 'var(--cat-other)']];
  const sum = parts.reduce((s, p) => s + p[1], 0);
  return card(
    'Where the time went',
    `${duration(day.report.trackedMs)} recorded`,
    sum
      ? [
          h('div', { class: 'split', role: 'img', 'aria-label': parts.map(([k, ms]) => `${k} ${duration(ms)}`).join(', ') }, parts.filter((p) => p[1] > 0).map(([, ms, c]) => h('b', { style: { flex: String(ms), background: c } }))),
          h('div', { class: 'totals' }, parts.map(([k, ms, c]) => h('div', {}, h('span', { class: 'k' }, h('i', { class: 'dot', style: { background: c } }), k), h('span', { class: 'v' }, duration(ms))))),
        ]
      : null,
    bars(items, (i) => colorOf(i.name)),
  );
}

let taskNotes = false;
let taskTargets = false;
let goalTasks = false;
let eveningCarry = false;
let captureCategories = [];
const captureKinds = ['task', 'idea', 'note', 'activity'];

function pastActivityFields(field, draftId) {
  const label = h('input', { type: 'text', required: true, maxlength: 200, dir: 'auto', placeholder: 'e.g. Walk to the shop' });
  const category = h('select', {}, h('option', { value: '' }, 'No category'),
    captureCategories.map((c) => h('option', { value: c }, cap(c))));
  const date = h('input', { type: 'date', required: true, max: today() });
  const from = h('input', { type: 'time', required: true });
  const until = h('input', { type: 'time', required: true });
  const preview = h('p', { class: 'hint', role: 'status' });
  const range = () => pastActivityPeriod(date.value, from.value, until.value, Date.now());
  const update = () => {
    const result = range();
    preview.textContent = result.error || duration(result.end - result.start) + (result.overnight ? ' · Ends ' + shortDay(dayKey(result.end)) : '') + ' · Saves to the time log';
    preview.classList.toggle('capture-error', !!result.error);
  };
  const recent = (minutes) => {
    const end = Date.now();
    const start = end - minutes * 60000;
    date.value = dayKey(start);
    from.value = clock(start);
    until.value = clock(end);
  };
  recent(15);
  const draft = formDraft(drafts, draftId, { label, category, date, from, until });
  for (const control of [date, from, until]) control.addEventListener('input', update);
  update();
  const shortcuts = h('div', { class: 'row recent-time' }, [15, 30, 60].map((n) =>
    h('button', { type: 'button', class: 'btn sm', onclick: () => {
      recent(n);
      draft.remember();
      update();
    } }, `Last ${n} min`)));
  return {
    focus: label,
    fields: [field('Activity', label), field('Category (optional)', category), shortcuts, field('Start date', date),
      h('div', { class: 'capture-times' }, field('From', from), field('Until', until)), preview],
    save() {
      const { error, start, end } = range();
      if (error) throw new Error(error);
      if (!label.value.trim()) throw new Error('Enter an activity first.');
      return api('/entries/past', { method: 'POST', body: { start, end, label: label.value.trim(), category: category.value || null } });
    },
  };
}

function targetPicker(selected) {
  const select = h('select', { 'aria-label': 'Project target (optional)', 'aria-describedby': 'task-target-hint' },
    h('option', { value: '' }, 'No project target'));
  const hint = h('small', { class: 'hint', id: 'task-target-hint', role: 'status' }, 'Loading open targets…');
  if (selected) {
    select.append(h('option', { value: selected }, 'Current target'));
    select.value = String(selected);
  }
  const field = h('label', { class: 'field target-picker' }, h('span', {}, 'Project target (optional)'), select, hint);
  api('/tasks/targets').then((options) => {
    const current = select.value;
    select.replaceChildren(h('option', { value: '' }, 'No project target'));
    for (const s of options) select.append(h('option', { value: s.id }, s.title + ' · ' + s.project));
    if (current && !options.some((s) => s.id === Number(current))) {
      select.append(h('option', { value: current }, 'Target unavailable'));
    }
    select.value = current;
    const describe = () => {
      const s = options.find((item) => item.id === Number(select.value));
      if (s) {
        hint.replaceChildren(h('bdi', {}, s.project), ' · ', h('bdi', {}, s.title), h('br'),
          s.total === null ? 'Checkbox' : amountText(s.total - s.done, s.unit) + ' remaining', ' · Confirm when you finish.');
      } else {
        hint.textContent = select.value ? 'Choose another target or remove the link.' : !options.length ? 'No open targets in active projects.' : '';
      }
    };
    select.addEventListener('change', describe);
    describe();
  }).catch((error) => {
    if (error instanceof SignedOut) return handle(error);
    hint.textContent = 'Could not load project targets. Reopen to retry.';
  });
  return { field, value: () => Number(select.value) || null };
}

// Native modal keeps the page and any unsaved editors underneath it intact.
function taskDialog(task = null, targetDay = null) {
  if (document.querySelector('dialog[open]')) return;
  const key = today();
  const tomorrow = shiftDay(key, 1);
  const universal = !task && !targetDay && captureCategories.length > 0;
  const taskDraftId = targetDay ? 'first-step:' + targetDay : 'quick-task';
  const draft = task ? null : drafts.get(taskDraftId);
  const picker = !task && taskTargets ? targetPicker(draft?.subtaskId) : null;
  const text = h('input', { type: 'text', dir: 'auto', required: true, maxlength: 300, value: draft?.text ?? '', placeholder: 'What do you need to do?' });
  const note = h('input', { type: 'text', dir: 'auto', maxlength: 240, value: task?.resumeNote ?? draft?.note ?? '', placeholder: 'e.g. Start at page 42' });
  const when = h('select', {},
    h('option', { value: key }, 'Today · ' + shortDay(key)),
    h('option', { value: tomorrow }, 'Tomorrow · ' + shortDay(tomorrow)));
  when.value = (draft?.day ?? targetDay) === tomorrow ? tomorrow : key;
  let mode = 'task';
  let draftId = taskDraftId;
  let save;
  const field = (caption, control) => h('label', { class: 'field' }, h('span', {}, caption), control);
  const error = h('div', { class: 'capture-error', role: 'alert' });
  const submit = h('button', { class: 'btn primary', type: 'submit' }, icon('check'), task ? 'Save note' : 'Add task');
  const dismiss = h('button', { type: 'button', class: 'btn ghost', onclick: () => {
    if (!task) drafts.write(draftId, null);
    if (universal) drafts.write('quick-mode', null);
    dialog.close();
  } }, task ? 'Cancel' : 'Discard');
  const panel = h('div', { class: 'capture-fields' });
  const tabs = h('div', { class: 'seg capture-modes', role: 'group', 'aria-label': 'Quick add type' },
    captureKinds.map((kind) => h('button', { type: 'button', onclick: () => choose(kind) }, cap(kind))));
  const form = h('form', {},
    h('header', {}, h('h2', { id: 'capture-title' }, task ? 'Resume here' : 'Quick add'),
      h('button', { class: 'icon-btn edit', type: 'button', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('close'))),
    universal ? tabs : null, panel,
    error,
    h('div', { class: 'capture-actions' },
      task?.resumeNote ? h('button', { class: 'btn ghost danger', type: 'button', onclick: () => {
        note.value = '';
        form.requestSubmit();
      } }, 'Remove note') : null,
      dismiss, submit));
  const dialog = h('dialog', { class: 'task-dialog', 'aria-labelledby': 'capture-title' }, form);
  function choose(kind) {
    mode = kind;
    draftId = mode === 'task' ? taskDraftId : 'quick-' + mode;
    if (universal) drafts.write('quick-mode', mode);
    [...tabs.children].forEach((button, i) => {
      button.classList.toggle('on', captureKinds[i] === mode);
      button.setAttribute('aria-pressed', String(captureKinds[i] === mode));
    });
    error.textContent = '';
    panel.oninput = null;
    let focus;
    if (mode === 'task') {
      panel.replaceChildren(task ? h('p', { dir: 'auto' }, task.text) : field('Task', text));
      if (taskNotes) panel.append(field(task ? 'Where should you pick up?' : 'First step (optional)', note));
      if (!task) {
        panel.append(field('Add to', when));
        if (picker) panel.append(picker.field);
        panel.oninput = () => drafts.write(taskDraftId, text.value || note.value || picker?.value()
          ? { text: text.value, note: note.value, day: when.value, subtaskId: picker?.value() } : null);
      }
      focus = task ? note : text;
      save = () => {
        if (!task && !text.value.trim()) throw new Error('Enter a task first.');
        const body = task ? {} : { day: when.value, text: text.value.trim() };
        if (picker) body.subtaskId = picker.value();
        if (taskNotes) body.resumeNote = note.value.trim() || null;
        return api(task ? '/tasks/' + task.id : '/tasks', { method: task ? 'PATCH' : 'POST', body });
      };
    } else if (mode === 'activity') {
      const activity = pastActivityFields(field, draftId);
      panel.replaceChildren(...activity.fields);
      focus = activity.focus;
      save = activity.save;
    } else {
      const draft = drafts.get(draftId);
      const area = h('textarea', { dir: 'auto', required: true, rows: 5, maxlength: 2000,
        placeholder: mode === 'idea' ? 'What would you like to try?' : 'What do you want to remember?', value: draft?.text ?? '' });
      panel.replaceChildren(field(cap(mode), area), h('p', { class: 'hint' }, 'Saved in Today’s notes and available for Evening review.'));
      panel.oninput = () => drafts.write(draftId, area.value ? { text: area.value } : null);
      focus = area;
      save = () => {
        if (!area.value.trim()) throw new Error('Enter some text first.');
        const requestId = drafts.get(draftId)?.requestId ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
        drafts.write(draftId, { text: area.value, requestId });
        return api('/quick-notes', { method: 'POST', body: { kind: mode, text: area.value.trim(), requestId } });
      };
    }
    submit.replaceChildren(icon('check'), task ? 'Save note' : mode === 'task' ? 'Add task' : mode === 'activity' ? 'Log activity' : 'Save ' + mode);
    focus.focus();
  }
  dialog.onclose = () => dialog.remove();
  dialog.oncancel = (e) => { if (submit.disabled) e.preventDefault(); };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    for (const control of form.elements) control.disabled = true;
    let saved;
    try {
      saved = await save();
    } catch (err) {
      if (err instanceof SignedOut) {
        dialog.close();
        return handle(err);
      }
      error.textContent = err.message;
      for (const control of form.elements) control.disabled = false;
      return;
    }
    if (!task) drafts.write(draftId, null);
    if (universal) drafts.write('quick-mode', null);
    dialog.close();
    if (mode === 'activity') {
      say(saved.created === null ? 'Already in your time log' : 'Activity logged · ' + span(saved.start, saved.end));
      await activitySaved(saved);
      return;
    }
    if (mode !== 'task') {
      main.querySelector('[data-quick-day="' + saved.day + '"]')?.addNote(saved);
      say(cap(mode) + ' saved in Today’s notes');
      return;
    }
    say(task ? (saved.resumeNote ? 'Resume note saved' : 'Resume note removed') : 'Task added for ' + longDate(saved.day));
    taskSaved(saved);
  };
  document.body.append(dialog);
  dialog.showModal();
  const last = drafts.get('quick-mode');
  choose(universal && captureKinds.includes(last) ? last : 'task');
}

function quickNotesCard(day, evening = false) {
  const items = [...(day.quickNotes ?? [])];
  const list = h('ul', { class: 'list quick-notes' });
  const count = h('p');
  const toggle = h('button', { type: 'button', class: 'btn sm soft' });
  const section = h('section', { class: 'card quick-notes-card', 'data-quick-day': day.date },
    h('header', {}, h('h2', {}, 'Ideas and notes'), count), list, evening ? toggle : null);
  let showReviewed = !evening;
  const draw = () => {
    section.hidden = !items.length;
    const pending = items.filter((item) => !item.reviewed).length;
    count.textContent = pending ? pending + ' to review' : 'All reviewed';
    toggle.hidden = items.length === pending;
    toggle.textContent = showReviewed ? 'Hide reviewed' : `Show reviewed (${items.length - pending})`;
    toggle.setAttribute('aria-expanded', String(showReviewed));
    list.replaceChildren(...items.filter((item) => showReviewed || !item.reviewed).map((item) => {
      const change = oneAtATime(async (remove) => {
        if (remove && !confirm(`Delete this ${item.kind}? This cannot be undone.`)) return;
        try {
          await api('/quick-notes/' + item.id, remove ? { method: 'DELETE' } : { method: 'PATCH', body: { reviewed: !item.reviewed } });
          if (remove) items.splice(items.indexOf(item), 1);
          else item.reviewed = !item.reviewed;
          draw();
          say(remove ? 'Deleted' : item.reviewed ? 'Reviewed' : 'Ready to review');
        } catch (error) { handle(error); }
      });
      return h('li', { 'data-source': 'quick-' + item.id },
        h('div', { class: 'grow' },
          h('small', {}, cap(item.kind), ' · ', item.day === day.date ? clock(item.created) : shortDay(item.day), item.reviewed ? ' · Reviewed' : ''),
          h('p', { dir: 'auto' }, item.text)),
        h('button', { class: 'btn sm', onclick: () => change(false) }, item.reviewed ? 'Reopen' : 'Mark reviewed'),
        h('button', { class: 'icon-btn', 'aria-label': 'Delete ' + item.kind, onclick: () => change(true) }, icon('close')));
    }));
  };
  toggle.onclick = () => { showReviewed = !showReviewed; draw(); };
  section.addNote = (item) => {
    if (!items.some((n) => n.id === item.id)) items.unshift(item);
    draw();
  };
  draw();
  return section;
}

const quickAdd = h('button', {
  type: 'button', class: 'btn soft quick-add', title: 'Quick add (Alt+Q)', 'aria-label': 'Quick add',
  'aria-keyshortcuts': 'Alt+Q', hidden: true, onclick: () => taskDialog(),
}, icon('plus'), h('span', {}, 'Quick add'));
let noteJump;
const searchNotes = h('button', { type: 'button', hidden: true, class: 'btn ghost quick-add', title: 'Search notes', 'aria-label': 'Search notes', onclick: noteSearch }, icon('search'));
document.querySelector('.topbar .spacer').after(searchNotes, quickAdd);

function noteSearch() {
  const query = h('input', { type: 'search', autofocus: true, autocomplete: 'off', required: true, maxlength: 120, placeholder: 'Keyword or phrase', 'aria-label': 'Search notes' });
  const from = h('input', { type: 'date' });
  const to = h('input', { type: 'date' });
  const results = h('div', { class: 'note-hits' });
  const status = h('p', { class: 'hint', role: 'status' }, 'Search ideas, notes, check-ins, projects and What I learned on this PC.');
  const labels = { idea: 'Idea', note: 'Note', learned: 'What I learned', morning: 'Morning note', evening: 'Evening note' };
  let ticket = 0;
  const open = (hit) => {
    const hash = hit.projectId ? '#projects/' + hit.projectId : '#today/' + hit.day;
    if (hit.projectId) projectTabs.set(hit.projectId, 'history');
    noteJump = { hash, date: hit.day, kind: hit.quickId ? 'quick-' + hit.quickId : hit.kind };
    dialog.close();
    if (location.hash === hash) render();
    else location.hash = hash;
  };
  async function search(offset) {
    const turn = ++ticket;
    const term = query.value.trim();
    results.replaceChildren();
    if (!term) { status.textContent = 'Enter a keyword or phrase.'; return; }
    status.textContent = 'Searching…';
    try {
      const { items, more } = await api('/notes/search', { method: 'POST', body: { query: term, from: from.value, to: to.value, offset } });
      if (turn !== ticket) return;
      status.textContent = items.length ? `Results ${offset + 1}–${offset + items.length} · newest first` : 'No matching notes. Try a shorter phrase or a wider date range.';
      for (const hit of items) {
        const at = hit.note.toLowerCase().indexOf(term.toLowerCase());
        const left = Math.max(0, at - 42);
        const right = at + term.length + 70;
        results.append(h('button', { type: 'button', onclick: () => open(hit) },
          h('strong', { dir: 'auto' }, hit.name || labels[hit.kind]), h('small', {}, longDate(hit.day)),
          h('span', { dir: 'auto' }, left ? '…' : '', hit.note.slice(left, at), h('mark', {}, hit.note.slice(at, at + term.length)),
            hit.note.slice(at + term.length, right), right < hit.note.length ? '…' : '')));
      }
      if (offset || more) results.append(h('div', { class: 'row' },
        offset ? h('button', { type: 'button', class: 'btn sm', onclick: () => search(offset - 15) }, 'Previous') : null,
        more ? h('button', { type: 'button', class: 'btn sm', onclick: () => search(offset + 15) }, 'Next') : null));
      results.scrollTop = 0;
    } catch (e) { if (e instanceof SignedOut) handle(e); else if (turn === ticket) status.textContent = e.message; }
  }
  const dialog = h('dialog', { class: 'task-dialog', 'aria-label': 'Search notes' },
    h('form', { onsubmit: (e) => { e.preventDefault(); search(0); }, oninput: () => { ticket++; results.replaceChildren(); status.textContent = ''; } },
      h('header', {}, h('h2', {}, 'Search notes'), h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: () => dialog.close() }, '×')),
      query, h('div', { class: 'row note-dates' }, h('label', { class: 'field' }, 'From', from), h('label', { class: 'field' }, 'Through', to)),
      h('button', { class: 'btn primary', type: 'submit' }, 'Search'), status, results));
  dialog.onclose = () => { ticket++; dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
}
window.addEventListener('keydown', (event) => {
  if (!quickAdd.hidden && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
      event.key.toLowerCase() === 'q' && !event.isComposing && !event.repeat) {
    event.preventDefault();
    taskDialog();
  }
});

function taskSaved(saved) {
  main.querySelector('[data-task-day="' + saved.day + '"]')?.taskSaved(saved);
  for (const control of main.querySelectorAll('.target-task')) control.taskChanged(saved);
  main.querySelector('.morning-priority')?.refreshPriority();
}

function taskTargetDialog(caption, title, fields, actions, save) {
  const error = h('p', { class: 'capture-error', role: 'alert' });
  const form = h('form', {},
    h('header', {}, h('h2', { id: 'target-title' }, title),
      h('button', { class: 'icon-btn edit', type: 'button', 'aria-label': 'Cancel', onclick: () => dialog.close() }, icon('close'))),
    caption ? h('p', { dir: 'auto' }, caption) : null, fields, error, h('div', { class: 'capture-actions' }, actions));
  const dialog = h('dialog', { class: 'task-dialog', 'aria-labelledby': 'target-title' }, form);
  let saved;
  let busy = false;
  dialog.oncancel = (e) => { if (busy) e.preventDefault(); };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    busy = true;
    for (const control of form.elements) control.disabled = true;
    try {
      saved = await save(e.submitter);
      dialog.close();
    } catch (err) {
      if (err instanceof SignedOut) {
        dialog.close();
        return handle(err);
      }
      error.textContent = err.message;
      busy = false;
      for (const control of form.elements) control.disabled = false;
    }
  };
  document.body.append(dialog);
  return new Promise((resolve) => {
    dialog.onclose = () => { dialog.remove(); resolve(saved); };
    dialog.showModal();
  });
}

function taskLinkButton(task) {
  if (!taskTargets || task.doneAt !== null || task.forwarded || task.target?.amount) return null;
  const title = task.target ? 'Change project target' : 'Link project target';
  return h('button', { class: 'icon-btn edit task-link', title, 'aria-label': title + ': ' + task.text,
    onclick: async () => {
      const picker = targetPicker(task.target?.subtaskId);
      const saved = await taskTargetDialog(task.text, title, picker.field,
        h('button', { class: 'btn primary', type: 'submit' }, icon('check'), 'Save link'),
        () => api('/tasks/' + task.id + '/target', { method: 'PUT', body: {
          linkId: task.target?.linkId ?? null, subtaskId: picker.value(),
        } }));
      if (!saved) return;
      taskSaved(saved);
      say(saved.target ? 'Linked to ' + saved.target.project : 'No project linked');
    },
  }, icon('link'));
}

function countTaskDialog(task) {
  const t = task.target;
  const check = t.total === null;
  const limit = Math.min(1_000_000, (t.total ?? 1) - t.done);
  const available = t.status === 'active' && limit > 0;
  const due = t.todayTarget === null ? 0 : t.todayTarget - t.doneToday;
  const input = h('input', { type: 'number', min: 1, max: limit, step: 1, required: true,
    inputmode: 'numeric', placeholder: 'Enter amount', value: due > 0 ? Math.min(limit, due) : '' });
  const preview = h('p', { class: 'hint', role: 'status' });
  const update = () => {
    const n = Number(input.value);
    preview.textContent = Number.isInteger(n) && n > 0 && n <= limit
      ? `After saving · ${t.doneToday + n} on ${shortDay(task.day)} · ${t.done + n} of ${amountText(t.total, t.unit)} total`
      : 'Up to ' + amountText(limit, t.unit) + ' remaining.';
  };
  input.oninput = update;
  update();
  const count = h('button', { class: 'btn primary', type: 'submit' }, icon('check'), check ? 'Finish both' : 'Count progress');
  const only = h('button', { class: 'btn', type: 'submit', formnovalidate: true }, 'Finish task only');
  input.onkeydown = (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      count.form.requestSubmit(count);
    }
  };
  const fields = [
    h('div', { class: 'target-detail' }, h('small', { dir: 'auto' }, t.project), h('strong', { dir: 'auto' }, t.title),
      h('span', {}, shortDay(task.day), !check ? ' · ' + amountText(t.doneToday, t.unit) + ' recorded' : '',
        !check && t.todayTarget !== null ? ' · Goal ' + t.todayTarget : '')),
    !available ? h('p', {}, t.status !== 'active' ? 'This project is no longer active.' : 'This target is already complete.')
      : check ? h('p', {}, 'Also mark the linked project item done?')
        : [h('label', { class: 'field' }, h('span', {}, t.unit ? 'Add progress (' + t.unit + ')' : 'Add progress'), input), preview],
  ];
  return taskTargetDialog(task.text, 'Finish task', fields, [only, available ? count : null], (button) =>
    api('/tasks/' + task.id + '/complete', { method: 'POST', body: {
      linkId: t.linkId, amount: button === count ? (check ? 1 : Number(input.value)) : 0,
      done: t.done, doneToday: t.doneToday, total: t.total, unit: t.unit,
    } }));
}

async function setTaskDone(task, done, refresh) {
  if (done && task.target?.amount === null) {
    // Evening can update progress in place. Show the latest values before asking.
    const current = await api('/tasks/' + task.id);
    if (current.doneAt !== null || current.target?.linkId !== task.target.linkId || current.target.amount !== null) {
      await refresh();
      say('This task changed. Check the updated list.');
      return false;
    }
    const saved = await countTaskDialog(current);
    if (!saved) return false;
    say(saved.target.amount ? 'Task done · Progress counted for ' + saved.target.project : 'Task done · Project unchanged');
  } else {
    await api('/tasks/' + task.id, { method: 'PATCH', body: { done } });
    if (task.target?.amount) say('Project progress kept · Edit it in Projects');
  }
  if (done && isPriority(task)) savePriority(null);
  await refresh();
  return true;
}

function taskLabel(task) {
  const origin = task.original;
  const t = task.target;
  return h('span', { class: 'grow text', dir: 'auto' }, h('span', { class: 'task-title' }, task.text),
    t ? h('small', { class: 'resume-line target-line' },
      h('a', { href: '#projects/' + t.projectId, dir: 'auto' }, t.project + ' · ' + t.title),
      t.amount ? ' · ' + (t.total === null ? 'Checked off' : 'Counted ' + amountText(t.amount, t.countedUnit)) + ' on ' + shortDay(t.countedDay)
        : t.amount === 0 ? ' · Task only' : '') : null,
    task.resumeNote && task.doneAt === null ? h('small', { class: 'resume-line', dir: 'auto' }, task.resumeNote) : null,
    origin ? h('small', { class: 'resume-line' }, h('a', { href: '#today/' + origin.day, onclick: () => {
      noteJump = { hash: '#today/' + origin.day, kind: 'task-' + origin.id };
    } }, 'From ' + shortDay(origin.day)), task.moves > 1 ? ' · carried ' + task.moves + ' times' : '') : null,
    task.forwarded ? h('small', { class: 'resume-line' }, 'Scheduled for ', h('a', { href: '#today/' + task.forwarded }, shortDay(task.forwarded))) : null);
}

function tasksCard(dayKeyValue, tasks, refresh, options = {}) {
  const { title = 'Tasks', note, allowAdd = true, extra, empty } = options;
  const input = h('input', { type: 'text', dir: 'auto', placeholder: 'Add a task and press Enter', 'aria-label': 'New task' });
  const draftId = 'task:' + dayKeyValue;
  input.value = drafts.get(draftId) ?? '';
  input.addEventListener('input', () => drafts.write(draftId, input.value));
  const add = oneAtATime(async () => {
    const text = input.value.trim();
    if (!text) return;
    try {
      await api('/tasks', { method: 'POST', body: { day: dayKeyValue, text } });
      if (input.value.trim() === text) {
        input.value = '';
        drafts.write(draftId, null);
      }
      await refresh(true);
    } catch (error) {
      handle(error);
    }
  });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  const done = tasks.filter((t) => t.doneAt !== null).length;
  const section = card(
    title,
    note ?? (tasks.length ? `${done} of ${tasks.length} done` : null),
    tasks.length
      ? h(
          'ul',
          { class: 'list' },
          tasks.map((task) =>
            h(
              'li',
              { class: `task${task.doneAt !== null ? ' done' : task.forwarded ? ' moved' : ''}`, 'data-source': 'task-' + task.id },
              task.forwarded ? icon('plan') : h('input', {
                type: 'checkbox',
                checked: task.doneAt !== null,
                'aria-label': `Done: ${task.text}`,
                onchange: async (e) => {
                  const box = e.target;
                  box.disabled = true;
                  try {
                    if (!await setTaskDone(task, box.checked, refresh)) box.checked = task.doneAt !== null;
                  } catch (error) {
                    box.checked = task.doneAt !== null;
                    handle(error);
                  } finally { box.disabled = false; }
                },
              }),
              taskLabel(task),
              task.doneAt !== null ? h('span', { class: 'time' }, `done ${clock(task.doneAt)}`) : null,
              taskLinkButton(task),
              extra?.(task),
              task.forwarded ? null : h('button', {
                class: 'icon-btn',
                title: 'Delete task',
                'aria-label': `Delete ${task.text}`,
                onclick: async () => {
                  try {
                    await api(`/tasks/${task.id}`, { method: 'DELETE' });
                    if (isPriority(task)) savePriority(null);
                    await refresh();
                  } catch (error) {
                    handle(error);
                  }
                },
              }, '×'),
            ),
          ),
        )
      : h('p', { class: 'empty' }, empty ?? (allowAdd ? 'No tasks yet.' : 'No tasks were set for this day.')),
    allowAdd ? h('div', { class: 'add-row' }, input, h('button', { class: 'btn primary', onclick: add }, 'Add')) : null,
  );
  section.dataset.taskDay = dayKeyValue;
  for (const [cls, caption] of [['moved', 'Rescheduled'], ['done', 'Completed']]) {
    if (cls === 'done' && !options.groupDone) continue;
    const rows = [...section.querySelectorAll('li.task.' + cls)];
    if (rows.length) section.append(h('details', { class: 'today-finished' },
      h('summary', {}, caption + ' (' + rows.length + ')'), h('ul', { class: 'list' }, rows)));
  }
  section.taskSaved = (saved) => {
    const index = tasks.findIndex((t) => t.id === saved.id);
    if (index < 0) tasks.push(saved);
    else tasks[index] = saved;
    if (options.redraw) return options.redraw();
    section.replaceWith(tasksCard(dayKeyValue, tasks, refresh, options));
    const summary = main.querySelector('[data-task-summary]');
    if (summary) summary.textContent = ` You finished ${done} of ${tasks.length} tasks.`;
    const open = main.querySelector('[data-open-count]');
    if (open) open.textContent = tasks.filter(actionable).length + ' open';
  };
  return section;
}

let lastGap = null;
function confirmPrivateTime(start, end, hasDraft) {
  const dialog = h('dialog', { class: 'task-dialog', 'aria-labelledby': 'private-title' },
    h('form', { method: 'dialog' },
      h('header', {}, h('h2', { id: 'private-title' }, 'Keep this time private?')),
      h('strong', { class: 'row private-range' }, icon('shield'), shortDay(dayKey(start)), ' · ', span(start, end), ' · ', duration(end - start)),
      h('p', {}, 'Raqib will remember just these times and stop asking about them. You can reopen them later.'),
      h('p', { class: 'hint' }, 'PC tracking stays unchanged. ' + (hasDraft ? 'Your draft will be cleared without logging it.' : 'No activity will be logged.')),
      h('div', { class: 'capture-actions' },
        h('button', { class: 'btn', value: 'cancel' }, 'Cancel'),
        h('button', { class: 'btn primary', value: 'private' }, 'Mark private'))));
  document.body.append(dialog);
  return new Promise((resolve) => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue === 'private');
    };
    dialog.showModal();
  });
}

function privateTimeList(day, refresh) {
  if (!day.privateTimes?.length) return null;
  return h('details', { class: 'private-times' },
    h('summary', {}, 'Private time (' + day.privateTimes.length + ')'),
    h('p', { class: 'hint' }, 'Reopen a period to see any gaps that still need logging.'),
    h('ul', { class: 'list' }, day.privateTimes.map((period) => {
      const times = span(period.start, period.end);
      const reopen = oneAtATime(async () => {
        try {
          await api('/private-times/' + period.id, { method: 'DELETE' });
          if (lastGap?.privateTime?.id === period.id) lastGap = null;
          await refresh();
          main.querySelector('.today-actions')?.showGap(period);
          say('Private time reopened');
        } catch (error) { handle(error); }
      });
      return h('li', {}, h('span', { class: 'grow' }, times, ' · ', duration(period.end - period.start)),
        h('button', { class: 'btn sm', 'aria-label': 'Reopen ' + times, onclick: reopen }, 'Reopen'));
    })));
}

function gapUndo(day, refresh) {
  const saved = lastGap;
  if (saved?.date !== day.date) return null;
  const { entry, privateTime, draftId, draft } = saved;
  const undo = oneAtATime(async () => {
    try {
      if (privateTime) await api('/private-times/' + privateTime.id, { method: 'DELETE' });
      else await api(entry.parts ? '/entries/split/undo' : '/entries/' + entry.id + '/undo', { method: 'POST', body: entry });
      if (!drafts.get(draftId)) drafts.write(draftId, draft);
      if (lastGap === saved) lastGap = null;
      await refresh();
      main.querySelector('.today-actions')?.showGap({ start: saved.start });
      main.querySelector(`[data-gap="${saved.start}"] input[type=text]`)?.focus();
      say('Gap reopened');
    } catch (error) { handle(error); }
  });
  const notice = h('div', { class: 'row gap-undo' },
    h('span', { role: 'status' }, privateTime ? 'Private · ' + span(privateTime.start, privateTime.end)
      : 'Logged ' + (entry.parts ?? [entry]).map((p) => p.label + ' · ' + span(p.start, p.end)).join(' / ')),
    h('button', { class: 'btn sm', onclick: undo }, 'Undo'),
    h('button', { class: 'btn ghost sm', onclick: () => { lastGap = null; notice.remove(); } }, 'Dismiss'));
  return notice;
}

function gapCard(day, gap, refresh, categories, compact = false) {
  const label = h('input', { type: 'text', dir: 'auto', maxlength: 200, placeholder: 'What were you doing?', list: 'life-labels', 'aria-label': 'What you were doing' });
  const category = h(
    'select',
    { 'aria-label': 'Category' },
    h('option', { value: '' }, 'Category (optional)'),
    categories.map((c) => h('option', { value: c }, c)),
  );
  const startInput = h('input', { type: 'time', value: clock(gap.start), 'aria-label': 'From' });
  const endInput = h('input', { type: 'time', value: clock(gap.end), 'aria-label': 'Until' });
  const initial = { start: startInput.value, end: endInput.value };
  const draftId = gapKey(day, gap);
  const draft = drafts.get(draftId);
  if (draft) {
    label.value = draft.label;
    category.value = draft.category;
    startInput.value = draft.start ?? initial.start;
    endInput.value = draft.end ?? initial.end;
  }
  let previousEnd = draft?.split?.previousEnd ?? null;
  const boundary = h('input', { type: 'time', 'aria-label': 'Split at', value: draft?.split?.at ?? '' });
  const nextLabel = h('input', { type: 'text', dir: 'auto', maxlength: 200, list: 'life-labels', placeholder: 'What happened next?', 'aria-label': 'Second activity', value: draft?.split?.label ?? '' });
  const nextCategory = category.cloneNode(true);
  nextCategory.setAttribute('aria-label', 'Second category');
  nextCategory.value = draft?.split?.category ?? '';
  const preview = h('p', { class: 'hint', 'aria-live': 'polite' });
  const second = h('div', { class: 'gap-second', hidden: !draft?.split },
    h('div', { class: 'row' }, h('label', { class: 'row' }, 'Split at', boundary), preview),
    h('div', { class: 'gap-form' }, nextLabel, nextCategory));
  const log = h('button', { class: 'btn primary', type: 'button' });
  const toggle = h('button', { class: 'btn', type: 'button' });
  const keepPrivate = h('button', { class: 'btn ghost keep-private', type: 'button', onclick: () => save(true) },
    icon('shield'), 'Private');
  const range = () => ({
    start: startInput.value === initial.start ? gap.start : onDay(day.date, startInput.value),
    end: endInput.value === initial.end ? gap.end : onDay(day.date, endInput.value),
  });
  const parts = () => splitGap(gap, { ...range(), label: label.value.trim(), category: category.value || null },
    onDay(day.date, boundary.value), { label: nextLabel.value.trim(), category: nextCategory.value || null });
  const update = () => {
    toggle.textContent = second.hidden ? 'Split' : 'Cancel split';
    keepPrivate.hidden = !second.hidden || !day.privateTimes;
    toggle.setAttribute('aria-expanded', String(!second.hidden));
    log.textContent = second.hidden ? 'Log it' : 'Log both';
    if (second.hidden) return;
    const pair = parts();
    preview.textContent = pair ? pair.map((p) => span(p.start, p.end)).join(' / ') : 'Choose a split inside the gap.';
  };
  const remember = () => {
    const value = gapDraft(label.value, category.value, startInput.value, endInput.value, initial);
    if (!second.hidden) value.split = { at: boundary.value, label: nextLabel.value, category: nextCategory.value, previousEnd };
    drafts.write(draftId, value.split || value.label || value.category || value.start !== null || value.end !== null ? value : null);
    update();
    for (const chip of chips) chip.classList.toggle('on', chip.textContent === label.value && chip.dataset.category === category.value);
  };
  for (const field of [label, category, startInput, endInput, boundary, nextLabel, nextCategory]) field.addEventListener('input', remember);
  toggle.onclick = () => {
    second.hidden = !second.hidden;
    if (second.hidden) {
      endInput.value = previousEnd ?? initial.end;
    } else {
      previousEnd = endInput.value === initial.end ? null : endInput.value;
      const { start, end } = range();
      // If Until was already shortened, use that time for the handoff.
      if (end > start && end < gap.end) {
        boundary.value = endInput.value;
        endInput.value = initial.end;
      } else if (!boundary.value || !parts()) {
        boundary.value = clock(Math.round((start + end) / 120000) * 60000);
      }
    }
    remember();
    if (!second.hidden) boundary.focus();
  };
  update();
  const quick = recentChoices(QUICK, day.report.entries);
  const planned = plannedGapChoice(day.plan, gap);
  if (planned) {
    const cat = categories.includes(planned.category) ? planned.category : '';
    const duplicate = quick.findIndex(([text, category]) => text === planned.label && category === cat);
    if (duplicate !== -1) quick.splice(duplicate, 1);
    quick.unshift([planned.label, cat, 'plan']);
  }
  const chips = quick.map(([text, cat, ic]) =>
    h('button', {
      class: 'chip' + (ic === 'plan' ? ' planned-choice' : '') + (label.value === text && category.value === cat ? ' on' : ''),
      'data-category': cat,
      title: ic === 'plan' ? 'From your plan · ' + span(planned.start, planned.end) : null,
      type: 'button',
      onclick: () => {
        label.value = text;
        category.value = cat;
        remember();
        label.focus();
      },
    }, icon(ic), text),
  );
  const choices = h('div', { class: 'chips' }, chips);
  if (chips.length > 3) {
    const more = h('button', { class: 'chip', type: 'button', onclick: () => expand(more.getAttribute('aria-expanded') !== 'true') });
    function expand(open) {
      chips.slice(3).forEach((chip) => { chip.hidden = !open; });
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Fewer' : 'More';
    }
    expand(chips.slice(3).some((chip) => chip.classList.contains('on')));
    choices.append(more);
  }
  const save = oneAtATime(async (isPrivate = false) => {
    const text = label.value.trim();
    if (!isPrivate && !text) {
      label.focus();
      say('Say what you were doing first', true);
      return;
    }
    const { start, end } = range();
    if (!(start < end)) {
      endInput.focus();
      return say('Choose a start and a later end time', true);
    }
    if (isPrivate) {
      if (start < gap.start || end > gap.end) return say('Choose times inside this gap', true);
      if (!await confirmPrivateTime(start, end, !!(text || category.value))) return;
    }
    const pair = second.hidden ? null : parts();
    if (!second.hidden && !pair) {
      boundary.focus();
      return say('Choose a split time inside this gap', true);
    }
    if (pair && !pair[1].label) {
      nextLabel.focus();
      return say('Enter the second activity', true);
    }
    const controls = label.closest('.gap-card').querySelectorAll('button, input, select');
    for (const control of controls) control.disabled = true;
    try {
      const afterLog = label.closest('.gap-card')?.afterLog;
      const receipt = { draftId, draft: drafts.get(draftId), date: day.date, start: gap.start, end: gap.end };
      if (isPrivate) {
        const privateTime = await api('/private-times', { method: 'POST', body: { start, end } });
        lastGap = { ...receipt, privateTime };
        say('Marked private');
      } else {
        const entry = pair ? await api('/entries/split', { method: 'POST', body: { parts: pair } })
          : await api('/entries', { method: 'POST', body: { start, end, label: text, category: category.value || null } });
        if (entry.created != null) lastGap = { ...receipt, entry };
        say(pair ? 'Logged both activities' : `Logged: ${text}`);
      }
      drafts.write(draftId, null);
      const stillEditing = label.isConnected;
      const page = location.hash;
      await refresh();
      if (!stillEditing || page !== location.hash) return;
      if (afterLog) afterLog();
      else {
        const remaining = [...main.querySelectorAll('[data-gap]:not(.for-later)')];
        const next = remaining.find((row) => Number(row.dataset.gap) >= gap.start) ?? remaining[0];
        next?.querySelector('input[type=text]')?.focus({ preventScroll: true });
        next?.scrollIntoView({ block: 'nearest' });
      }
    } catch (error) {
      handle(error);
    } finally {
      for (const control of controls) control.disabled = false;
    }
  });
  log.onclick = () => save();
  label.addEventListener('keydown', (e) => e.key === 'Enter' && save());
  nextLabel.addEventListener('keydown', (e) => e.key === 'Enter' && save());
  const why = gap.kind === 'idle' ? `PC on but untouched${gap.onScreen ? `, ${gap.onScreen} on screen` : ''}` : 'PC off, asleep, or locked';
  const laterKey = 'later:' + draftId;
  const resume = h('button', { class: 'btn sm', type: 'button', onclick: () => {
    row.resumeGap();
    label.focus();
  } }, 'Resume');
  const later = h('button', { class: 'btn ghost', type: 'button', 'aria-label': 'Review gap later', onclick: () => {
    drafts.write(laterKey, true);
    row.classList.add('for-later');
    const next = compact && nextOpenGap(day, gap.start, drafts);
    if (next) {
      main.querySelector('.today-actions').showGap(next);
      main.querySelector('[data-gap] input[type=text]')?.focus({ preventScroll: true });
    } else resume.focus();
    say('Set aside in this tab. The gap stays open.');
  } }, 'Later');
  const row = h(
    'div',
    { class: 'gap-card', 'data-gap': gap.start },
    h('div', { class: 'row gap-later' },
      h('span', { class: 'grow' }, span(gap.start, gap.end), ' · For later'), resume),
    compact ? null : h('div', { class: 'gap-top' }, h('strong', {}, span(gap.start, gap.end), h('span', {}, duration(gap.ms))), h('span', { class: 'why' }, why)),
    choices,
    h('div', { class: 'gap-form' }, label, category, startInput, h('span', { class: 'to' }, 'to'), endInput),
    second,
    h('div', { class: 'row gap-actions' }, later, keepPrivate, toggle, log),
  );
  row.classList.toggle('for-later', !!drafts.get(laterKey));
  row.resumeGap = () => {
    drafts.write(laterKey, null);
    row.classList.remove('for-later');
  };
  return row;
}

function gapsCard(day, refresh, { title = 'Gaps to log', note } = {}) {
  const datalist = h('datalist', { id: 'life-labels' }, QUICK.map(([text]) => h('option', { value: text })));
  return card(
    title,
    note ?? (day.gaps.length ? `${day.gaps.length} left · ${duration(day.gapMs)}` : null),
    gapUndo(day, refresh),
    datalist,
    day.gaps.length
      ? day.gaps.map((gap) => gapCard(day, gap, refresh, day.entryCategories))
      : h('p', { class: 'empty' }, 'Nothing left to log. Every stretch away from the PC is accounted for.'),
    privateTimeList(day, refresh),
  );
}

function entryEditRow(day, e, refresh, done) {
  const label = h('input', { type: 'text', dir: 'auto', value: e.label, list: 'life-labels', 'aria-label': 'What you did', maxlength: 200 });
  const cats = [...new Set([...(day.entryCategories ?? []), ...(e.category ? [e.category] : [])])];
  const category = h(
    'select',
    { 'aria-label': 'Category' },
    h('option', { value: '' }, 'No category'),
    cats.map((c) => h('option', { value: c, selected: c === e.category }, c)),
  );
  category.value = e.category ?? '';
  const startInput = h('input', { type: 'time', value: clock(e.start), 'aria-label': 'From' });
  const endInput = h('input', { type: 'time', value: clock(e.end), 'aria-label': 'Until' });
  const initial = { start: startInput.value, end: endInput.value };
  const save = oneAtATime(async () => {
    const text = label.value.trim();
    if (!text) {
      label.focus();
      say('Say what you did first', true);
      return;
    }
    // Times left as they were keep their exact moment (and day, for entries that cross midnight).
    const start = startInput.value === initial.start ? e.start : onDay(dayKey(e.start), startInput.value);
    let end = endInput.value === initial.end ? e.end : onDay(dayKey(e.end), endInput.value);
    if (end <= start) end = onDay(dayKey(start + 86400000), endInput.value);
    try {
      await api(`/entries/${e.id}`, { method: 'PUT', body: { start, end, label: text, category: category.value || null } });
      say(`Updated: ${text}`);
      await refresh();
    } catch (error) {
      handle(error);
    }
  });
  const row = h(
    'li',
    { class: 'entry-edit' },
    h(
      'div',
      { class: 'gap-form' },
      label, category, startInput, h('span', { class: 'to' }, 'to'), endInput,
      h('button', { class: 'btn primary sm', onclick: save }, 'Save'),
      h('button', { class: 'btn sm', onclick: done }, 'Cancel'),
    ),
  );
  row.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && ev.target.tagName !== 'BUTTON') save();
    if (ev.key === 'Escape') done();
  });
  return row;
}

function activitySaved(saved) {
  const key = main.querySelector('[data-log-day]')?.dataset.logDay;
  if (!key || saved.end <= parseDay(key) || saved.start >= parseDay(shiftDay(key, 1))) return;
  // The timeline, gaps and totals all depend on this entry. Don't replace an
  // editor under the dialog just to refresh those views.
  if (!main.querySelector('[data-edited], .entry-edit')) return render();
  if (!main.querySelector('.activity-saved')) {
    main.prepend(h('div', { class: 'row callout activity-saved', role: 'status' },
      h('span', { class: 'grow' }, 'Activity saved. Finish your edits before refreshing the day.'),
      h('button', { class: 'btn sm', onclick: render }, 'Refresh day')));
  }
}

function entriesCard(day, refresh) {
  const entries = day.report.entries;
  const viewRow = (e) =>
    h(
      'li',
      {},
      h('i', { class: 'dot logged' }),
      h('span', { class: 'time' }, span(e.start, e.end)),
      h('span', { class: 'grow', dir: 'auto' }, e.label, e.category ? h('span', { class: 'time' }, ` · ${e.category}`) : null),
      h('span', { class: 'time' }, duration(e.end - e.start)),
      h('button', {
        class: 'icon-btn edit',
        title: 'Edit',
        'aria-label': `Edit ${e.label}`,
        onclick: (ev) => {
          const li = ev.currentTarget.closest('li');
          const back = () => editor.replaceWith(viewRow(e));
          const editor = entryEditRow(day, e, refresh, back);
          li.replaceWith(editor);
          editor.querySelector('input')?.focus();
        },
      }, '✎'),
      h('button', {
        class: 'icon-btn',
        title: 'Remove',
        'aria-label': `Remove ${e.label}`,
        onclick: async () => {
          try {
            await api(`/entries/${e.id}`, { method: 'DELETE' });
            await refresh();
          } catch (error) {
            handle(error);
          }
        },
      }, '×'),
    );
  const section = card(
    'You logged',
    entries.length ? `${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}` : null,
    entries.length
      ? h('ul', { class: 'list' }, entries.map(viewRow))
      : h('p', { class: 'empty' }, 'Nothing logged yet. Fill in the gaps to see your whole day here.'),
  );
  section.dataset.logDay = day.date;
  return section;
}

function dayStats(day) {
  const r = day.report;
  const f = r.longestFocus;
  return h(
    'div',
    { class: 'stats' },
    stat('Active on the PC', duration(day.activeMs), `${duration(r.idleMs)} idle`),
    stat('Focused', duration(day.focusMs), `${duration(day.distractionMs)} on distractions${day.logged.ms ? `, ${duration(day.logged.ms)} logged off the PC` : ''}`),
    day.logged.phoneMs ? stat('On the phone', duration(day.logged.phoneMs), day.logged.phoneDistractionMs ? `${duration(day.logged.phoneDistractionMs)} social media or video` : 'logged') : null,
    stat('Longest focus', f ? duration(f.ms) : '—', f ? span(f.start, f.end) : null),
    stat('Switches', String(r.switches), 'focus ⇄ distraction'),
    stat('Background sound', duration(r.multitasking.listeningMs), r.multitasking.whileActiveMs ? `${duration(r.multitasking.whileActiveMs)} while busy` : null),
  );
}

// ------------------------------------------------------------------ check-ins, goals, sleep

const MOODS = [['😞', 'Awful'], ['🙁', 'Low'], ['😐', 'Okay'], ['🙂', 'Good'], ['😄', 'Great']];
const ENERGY = [['🪫', 'Drained'], ['😴', 'Tired'], ['😐', 'Okay'], ['💪', 'Good'], ['⚡', 'Full of energy']];
const moodWord = (n) => (n ? MOODS[Math.round(n) - 1][1] : '—');
const ratingText = (scale, n) => (n ? `${scale[Math.round(n) - 1][0]} ${scale[Math.round(n) - 1][1]}` : '—');

function ratingRow(name, scale, value, onPick) {
  const said = h('span', { class: 'said' }, value ? scale[value - 1][1] : '');
  return h(
    'div',
    { class: 'rating', role: 'group', 'aria-label': name },
    h('span', { class: 'what' }, name),
    h(
      'span',
      { class: 'scale' },
      scale.map(([emoji, word], i) =>
        h('button', {
          type: 'button',
          class: value === i + 1 ? 'on' : '',
          title: word,
          'aria-label': `${name}: ${word}`,
          'aria-pressed': String(value === i + 1),
          onclick: () => onPick(value === i + 1 ? null : i + 1),
        }, scale === ENERGY ? h('span', { class: 'energy-meter', 'aria-hidden': 'true' },
          h('i', { style: { width: (i * 23 + 8) + '%' } })) : emoji),
      ),
    ),
    said,
  );
}

// ------------------------------------------------------------------ note editor
// Notes stay plain text with light Markdown (**bold**, - lists, - [ ] checks, # headings),
// so the CLI and the skill read them as they are. The preview is built node by node, never as HTML.

const NOTE_MAX = 10000;
const LIST_RE = /^(\s*)([-*+] \[[ xX]\] |[-*+] |(\d+)[.)] |> )/;

/** Inline Markdown into text nodes and elements. */
function inlineNote(text) {
  const out = [];
  const re = /\*\*(.+?)\*\*|~~(.+?)~~|==(.+?)==|`([^`]+)`|\*([^*\s](?:[^*]*?[^*\s])?)\*|(?<![\p{L}\p{N}])_([^_\s](?:[^_]*?[^_\s])?)_(?![\p{L}\p{N}])/gu;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) out.push(h('strong', {}, inlineNote(m[1])));
    else if (m[2] !== undefined) out.push(h('s', {}, inlineNote(m[2])));
    else if (m[3] !== undefined) out.push(h('mark', {}, inlineNote(m[3])));
    else if (m[4] !== undefined) out.push(h('code', {}, m[4]));
    else out.push(h('em', {}, inlineNote(m[5] ?? m[6])));
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** A note as formatted blocks. `onToggle(lineIndex)` makes check items clickable. */
function renderNote(text, onToggle) {
  const root = h('div', { class: 'note-view', dir: 'auto' });
  let list = null;
  let para = null;
  const close = () => ((list = null), (para = null));
  text.split('\n').forEach((line, i) => {
    const indent = Math.floor((line.match(/^\s*/)[0].replace(/\t/g, '  ').length) / 2);
    const t = line.trim();
    let m;
    if (!t) return close();
    if ((m = t.match(/^(#{1,3})\s+(.*)$/))) {
      close();
      return root.append(h(`h${m[1].length + 2}`, { class: 'note-h' }, inlineNote(m[2])));
    }
    if (/^(-{3,}|\*{3,})$/.test(t)) return close(), root.append(h('hr', {}));
    if ((m = t.match(/^>\s?(.*)$/))) {
      close();
      const prev = root.lastElementChild;
      if (prev?.tagName === 'BLOCKQUOTE') return prev.append(h('br'), ...inlineNote(m[1]));
      return root.append(h('blockquote', {}, inlineNote(m[1])));
    }
    const check = t.match(/^[-*+] \[([ xX])\]\s?(.*)$/);
    const bullet = !check && t.match(/^[-*+]\s+(.*)$/);
    const num = !check && !bullet && t.match(/^(\d+)[.)]\s+(.*)$/);
    if (check || bullet || num) {
      para = null;
      const tag = num ? 'ol' : 'ul';
      const kind = check ? 'checks' : tag;
      if (!list || list.dataset.kind !== kind) {
        list = h(tag, { class: `note-list ${kind}`, 'data-kind': kind }, null);
        if (num) list.start = Number(num[1]);
        root.append(list);
      }
      const style = indent ? { marginInlineStart: `${indent * 20}px` } : undefined;
      if (check) {
        const done = check[1] !== ' ';
        const box = h('input', { type: 'checkbox', checked: done, disabled: !onToggle, 'aria-label': check[2] || 'Item' });
        if (onToggle) box.addEventListener('change', () => onToggle(i));
        return list.append(h('li', { class: done ? 'done' : '', style }, h('label', {}, box, h('span', {}, inlineNote(check[2])))));
      }
      return list.append(h('li', { style }, inlineNote((bullet ?? num)[bullet ? 1 : 2])));
    }
    list = null;
    if (para) para.append(h('br'), ...inlineNote(t));
    else root.append((para = h('p', {}, inlineNote(t))));
  });
  return root;
}

/**
 * A small text editor over a textarea: toolbar, shortcuts, lists that continue on Enter,
 * Tab to indent list items, a preview, word count, and autosave. `onSave(text)` stores it;
 * the returned element has `flush()` to save anything still pending.
 */
function noteEditor({ value = '', placeholder, label = 'Note', onSave }) {
  const area = h('textarea', { class: 'note-input', placeholder, 'aria-label': label, dir: 'auto', maxlength: NOTE_MAX, spellcheck: 'true' });
  area.value = value;
  let saved = value;
  let timer;
  let saving = null;
  const status = h('span', { class: 'note-status', 'aria-live': 'polite' }, value ? 'Saved' : '');
  const count = h('span', { class: 'note-count' });

  const grow = () => {
    area.style.height = 'auto';
    area.style.height = `${Math.min(Math.max(area.scrollHeight + 2, 120), 520)}px`;
  };
  const counts = () => {
    const words = area.value.trim() ? area.value.trim().split(/\s+/).length : 0;
    count.textContent = `${words} word${words === 1 ? '' : 's'}${area.value.length > NOTE_MAX * 0.9 ? ` · ${NOTE_MAX - area.value.length} characters left` : ''}`;
  };
  const save = async () => {
    clearTimeout(timer);
    while (saving) await saving;
    const text = area.value;
    if (text === saved) return true;
    status.textContent = 'Saving…';
    saving = (async () => {
      try {
        await onSave(text);
        saved = text;
        status.textContent = `Saved ${clock(Date.now())}`;
      } catch (error) {
        status.textContent = 'Not saved';
        handle(error);
      }
    })();
    await saving;
    saving = null;
    return area.value === saved;
  };
  const changed = () => {
    grow();
    counts();
    if (area.value !== saved) status.textContent = 'Editing…';
    clearTimeout(timer);
    timer = setTimeout(save, 1200);
    if (!view.hidden) showPreview();
  };

  /** Replaces [start, end) through the browser's own editing, so Ctrl+Z still undoes it. */
  const replace = (start, end, text, selStart = start + text.length, selEnd = selStart) => {
    area.focus();
    area.setSelectionRange(start, end);
    if (!document.execCommand('insertText', false, text)) area.setRangeText(text, start, end, 'end');
    area.setSelectionRange(selStart, selEnd);
    changed();
  };
  const lineBounds = () => {
    const v = area.value;
    const start = v.lastIndexOf('\n', area.selectionStart - 1) + 1;
    let end = v.indexOf('\n', area.selectionEnd - (area.selectionEnd > area.selectionStart && v[area.selectionEnd - 1] === '\n' ? 1 : 0));
    if (end === -1) end = v.length;
    return [start, end];
  };

  const wrap = (mark) => {
    const { selectionStart: s, selectionEnd: e, value: v } = area;
    const sel = v.slice(s, e);
    if (v.slice(s - mark.length, s) === mark && v.slice(e, e + mark.length) === mark) {
      return replace(s - mark.length, e + mark.length, sel, s - mark.length, e - mark.length);
    }
    if (sel.startsWith(mark) && sel.endsWith(mark) && sel.length >= mark.length * 2) {
      const inner = sel.slice(mark.length, -mark.length);
      return replace(s, e, inner, s, s + inner.length);
    }
    replace(s, e, `${mark}${sel}${mark}`, s + mark.length, e + mark.length);
  };

  /** Puts `prefix` on every selected line, or takes it off when they all have it already. */
  const prefixLines = (kind) => {
    const [start, end] = lineBounds();
    const lines = area.value.slice(start, end).split('\n');
    const strip = (l) => l.replace(/^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> |#{1,3} )/, '$1');
    const has = {
      bullet: (l) => /^\s*[-*+] (?!\[[ xX]\] )/.test(l),
      number: (l) => /^\s*\d+[.)] /.test(l),
      check: (l) => /^\s*[-*+] \[[ xX]\] /.test(l),
      quote: (l) => /^\s*> /.test(l),
    }[kind];
    const blank = lines.length === 1 && !lines[0].trim(); // an empty line starts a new list
    const all = !blank && lines.every((l) => !l.trim() || has(l));
    let n = 0;
    const next = lines.map((l) => {
      if (!l.trim() && !blank) return l;
      const bare = strip(l);
      if (all) return bare;
      const [, ws, rest] = bare.match(/^(\s*)(.*)$/);
      const p = { bullet: '- ', number: `${++n}. `, check: '- [ ] ', quote: '> ' }[kind];
      return `${ws}${p}${rest}`;
    });
    const text = next.join('\n');
    replace(start, end, text, start + text.length);
  };

  /** Cycles the line through heading sizes: none, #, ##, ###, none. */
  const heading = () => {
    const [start, end] = lineBounds();
    const line = area.value.slice(start, end);
    const level = (line.match(/^(#{1,3}) /)?.[1].length ?? 0);
    const bare = line.replace(/^#{1,3} /, '').replace(/^\s*(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/, '');
    const text = level === 3 ? bare : `${'#'.repeat(level + 1)} ${bare}`;
    replace(start, end, text, start + text.length);
  };

  const indent = (out) => {
    const [start, end] = lineBounds();
    const lines = area.value.slice(start, end).split('\n');
    const text = lines.map((l) => (out ? l.replace(/^( {1,2}|\t)/, '') : `  ${l}`)).join('\n');
    if (lines.length > 1) return replace(start, end, text, start, start + text.length);
    const caret = Math.max(start, area.selectionStart + text.length - (end - start));
    replace(start, end, text, caret);
  };

  const insertLine = (text) => {
    const { selectionStart: s, value: v } = area;
    const before = s > 0 && v[s - 1] !== '\n' ? '\n' : '';
    replace(s, area.selectionEnd, `${before}${text}\n`);
  };

  area.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && !e.shiftKey && k === 'b') return e.preventDefault(), wrap('**');
    if (mod && !e.shiftKey && k === 'i') return e.preventDefault(), wrap('*');
    if (mod && e.shiftKey && k === 'x') return e.preventDefault(), wrap('~~');
    if (mod && e.shiftKey && k === 'h') return e.preventDefault(), wrap('==');
    if (mod && !e.shiftKey && k === 'e') return e.preventDefault(), wrap('`');
    if (mod && e.shiftKey && (e.code === 'Digit8' || k === '*')) return e.preventDefault(), prefixLines('bullet');
    if (mod && e.shiftKey && (e.code === 'Digit7' || k === '&')) return e.preventDefault(), prefixLines('number');
    if (mod && e.shiftKey && (e.code === 'Digit9' || k === '(')) return e.preventDefault(), prefixLines('check');
    if (mod && k === 's') return e.preventDefault(), save();
    if (mod && k === 'enter') return e.preventDefault(), save();
    if (e.key === 'Tab' && !mod && !e.altKey) {
      const [start, end] = lineBounds();
      // Only inside a list or across lines, so Tab still moves on from plain text.
      if (LIST_RE.test(area.value.slice(start, end)) || area.value.slice(area.selectionStart, area.selectionEnd).includes('\n')) {
        e.preventDefault();
        indent(e.shiftKey);
      }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !mod && !e.isComposing && area.selectionStart === area.selectionEnd) {
      const s = area.selectionStart;
      const start = area.value.lastIndexOf('\n', s - 1) + 1;
      const line = area.value.slice(start, s);
      const m = line.match(LIST_RE);
      if (!m) return;
      e.preventDefault();
      if (line.slice(m[0].length).trim() === '' && area.value.slice(s).split('\n')[0].trim() === '') {
        // Enter on an empty item ends the list (or steps out one level).
        if (m[1]) return replace(start, s, `${m[1].slice(2)}${m[2]}`);
        return replace(start, s, '');
      }
      const marker = m[3] ? `${Number(m[3]) + 1}${m[2].trim().slice(-1)} ` : /\[[ xX]\]/.test(m[2]) ? `${m[2][0]} [ ] ` : m[2];
      replace(s, s, `\n${m[1]}${marker}`);
    }
  });
  area.addEventListener('input', changed);
  area.addEventListener('blur', () => save());
  area.addEventListener('paste', () => setTimeout(grow, 0));

  const view = h('div', { class: 'note-preview' });
  view.hidden = true;
  const toggleLine = (i) => {
    const lines = area.value.split('\n');
    lines[i] = lines[i].replace(/\[([ xX])\]/, (_, c) => (c === ' ' ? '[x]' : '[ ]'));
    const start = lines.slice(0, i).reduce((n, l) => n + l.length + 1, 0);
    const old = area.value.split('\n')[i];
    // The textarea is hidden in preview, so edit its text directly rather than through the caret.
    area.setRangeText(lines[i], start, start + old.length, 'preserve');
    changed();
    save();
  };
  const showPreview = () => {
    view.replaceChildren(area.value.trim() ? renderNote(area.value, toggleLine) : h('p', { class: 'hint' }, 'Nothing written yet.'));
  };

  const btn = (labelText, title, run, cls = '') =>
    h('button', { type: 'button', class: `tb ${cls}`, title, 'aria-label': title, onmousedown: (e) => e.preventDefault(), onclick: run }, labelText);
  const previewBtn = h('button', { type: 'button', class: 'tb tb-text', 'aria-pressed': 'false', title: 'Preview how it reads' }, 'Preview');
  const formatting = h(
    'div',
    { class: 'tb-group' },
    btn('B', 'Bold (Ctrl+B)', () => wrap('**'), 'tb-b'),
    btn('I', 'Italic (Ctrl+I)', () => wrap('*'), 'tb-i'),
    btn('S', 'Strikethrough (Ctrl+Shift+X)', () => wrap('~~'), 'tb-s'),
    btn('H', 'Highlight (Ctrl+Shift+H)', () => wrap('=='), 'tb-mark'),
    h('i', { class: 'tb-sep' }),
    btn('H₁', 'Heading (click again for smaller, then off)', heading),
    btn('•', 'Bulleted list (Ctrl+Shift+8)', () => prefixLines('bullet')),
    btn('1.', 'Numbered list (Ctrl+Shift+7)', () => prefixLines('number')),
    btn('☐', 'Checklist (Ctrl+Shift+9)', () => prefixLines('check')),
    btn('❝', 'Quote', () => prefixLines('quote')),
    btn('—', 'Divider', () => insertLine('---')),
    btn('⇥', 'Indent list item (Tab)', () => indent(false)),
    btn('⇤', 'Outdent list item (Shift+Tab)', () => indent(true)),
    h('i', { class: 'tb-sep' }),
    btn('↶', 'Undo (Ctrl+Z)', () => (area.focus(), document.execCommand('undo'), changed())),
    btn('↷', 'Redo (Ctrl+Y)', () => (area.focus(), document.execCommand('redo'), changed())),
  );
  formatting.hidden = true;
  const tools = h('button', { type: 'button', class: 'tb tb-text', 'aria-expanded': 'false',
    onclick: () => {
      formatting.hidden = !formatting.hidden;
      tools.setAttribute('aria-expanded', String(!formatting.hidden));
    },
  }, 'Formatting');
  previewBtn.addEventListener('click', () => {
    const on = view.hidden;
    view.hidden = !on;
    area.hidden = on;
    tools.hidden = on;
    formatting.hidden = on || tools.getAttribute('aria-expanded') !== 'true';
    previewBtn.setAttribute('aria-pressed', String(on));
    previewBtn.textContent = on ? 'Write' : 'Preview';
    if (on) showPreview();
    else area.focus(), grow();
  });

  const box = h(
    'div',
    { class: 'note-editor' },
    h('div', { class: 'note-toolbar', role: 'group', 'aria-label': `${label} formatting` }, tools, previewBtn, formatting),
    area,
    view,
    h('div', { class: 'note-foot' }, count, status, h('button', { type: 'button', class: 'btn sm', onclick: () => save() }, 'Save')),
  );
  box.flush = save;
  counts();
  requestAnimationFrame(grow);
  return box;
}

/** The morning or evening check-in: mood, energy, and a note written in the note editor. */
function checkinCard(dayKeyValue, part, checkins, refresh, { title, note, withNote = false, notePrompt, extra = [] } = {}) {
  const current = checkins.find((c) => c.part === part) ?? { mood: null, energy: null, note: null };
  const editor = withNote
    ? noteEditor({
        value: current.note ?? '',
        placeholder: notePrompt ?? 'Anything that affected how you felt? (optional)',
        label: part === 'morning' ? 'Morning note' : 'Evening note',
        onSave: (text) => api('/checkins', { method: 'PUT', body: { day: dayKeyValue, part, note: text } }),
      })
    : null;
  const save = async (change, message) => {
    try {
      if (editor && !await editor.flush()) return;
      await api('/checkins', { method: 'PUT', body: { day: dayKeyValue, part, ...change } });
      if (message) say(message);
      await refresh();
    } catch (error) {
      handle(error);
    }
  };
  return card(
    title ?? (part === 'morning' ? 'How are you feeling?' : 'How did you feel today?'),
    note ?? (current.mood || current.energy ? `Saved ${clock(current.at)}` : null),
    ratingRow('Mood', MOODS, current.mood, (v) => save({ mood: v })),
    ratingRow('Energy', ENERGY, current.energy, (v) => save({ energy: v })),
    editor ? reviewSection(dayKeyValue, part + '-note', part, 'Journal note', 'Optional · Saves as you type', editor) : null,
    ...extra,
  );
}

/** What you learned that day, written in the note editor and saved as you type. */
function learnedCard(dayKeyValue, learned, { title } = {}) {
  const editor = noteEditor({
    value: learned?.text ?? '',
    placeholder: 'An idea, a fact, a skill, a lesson from a mistake…\nTip: - for a list, **bold**',
    label: 'What I learned',
    onSave: (text) => api('/learned', { method: 'PUT', body: { day: dayKeyValue, text } }),
  });
  const box = card(title ?? (dayKeyValue === today() ? 'What I learned today' : 'What I learned'), null, editor);
  box.dataset.source = 'learned';
  return box;
}

/** Today page: both check-ins at a glance, with a link to fill in what's missing. */
function moodSummaryCard(day, refresh) {
  const morning = day.checkins.find((c) => c.part === 'morning');
  const evening = day.checkins.find((c) => c.part === 'evening');
  // Today the morning ratings stay clickable all day, so mood and energy can each be picked (or changed)
  // in any order — collapsing to a read-only summary after the first click locked the other one out.
  if (day.date === today()) {
    const done = morning?.mood != null && morning?.energy != null;
    return checkinCard(day.date, 'morning', day.checkins, refresh, {
      title: done ? 'Mood and energy' : 'Check in: how are you feeling?',
      note: done ? `Morning · saved ${clock(morning.at)}` : (morning?.mood != null || morning?.energy != null) ? 'Pick both mood and energy' : null,
      extra: [
        h('div', { class: 'mini-checkins', style: { marginTop: '8px' } }, h('div', { class: 'part' }, h('span', {}, 'Evening'), h('span', {}, evening ? `${ratingText(MOODS, evening.mood)} · energy ${evening.energy ?? '—'}/5` : 'not yet'))),
        morning?.note ? h('div', { class: 'note-summary', 'data-source': 'morning' }, h('h3', {}, 'Morning note'), renderNote(morning.note)) : null,
        evening?.note ? h('div', { class: 'note-summary', 'data-source': 'evening' }, h('h3', {}, 'Evening note'), renderNote(evening.note)) : null,
        !evening ? h('p', { class: 'hint', style: { marginTop: '8px' } }, 'The evening log asks again. ', h('a', { href: '#evening' }, 'Check in now')) : null,
      ],
    });
  }
  const line = (label, c) =>
    h('div', { class: 'part' }, h('span', {}, label), h('span', {}, c ? `${ratingText(MOODS, c.mood)} · energy ${c.energy ?? '—'}/5` : 'not yet'));
  return card(
    'Mood and energy',
    null,
    h('div', { class: 'mini-checkins' }, line('Morning', morning), line('Evening', evening)),
    morning?.note ? h('div', { class: 'note-summary', 'data-source': 'morning' }, h('h3', {}, 'Morning note'), renderNote(morning.note)) : null,
    evening?.note ? h('div', { class: 'note-summary', 'data-source': 'evening' }, h('h3', {}, 'Evening note'), renderNote(evening.note)) : null,
    !evening && day.date === today() ? h('p', { class: 'hint', style: { marginTop: '8px' } }, 'The evening log asks again. ', h('a', { href: '#evening' }, 'Check in now')) : null,
  );
}

const RESULTS = [['met', 'Met'], ['partly', 'Partly'], ['missed', 'Missed']];

/** The day's goals. `review` shows how each went (evening); otherwise they can be added (morning). */
function goalLabel(goal, tasks, refresh) {
  const label = h('span', { class: 'grow goal-label' }, h('bdi', { dir: 'auto' }, goal.text));
  if (!goalTasks || !tasks) return label;
  const linked = tasks.find(t => t.id === goal.taskId);
  if (linked) {
    const status = linked.doneAt !== null ? 'Done' : linked.forwarded ? 'Moved to ' + shortDay(linked.forwarded) : linked.later ? 'Saved for later' : 'Open';
    label.append(h('small', {}, status + ' · ', h('bdi', {}, linked.text), linked.target ? ' · ' + linked.target.project : ''));
  }
  if (goal.day < today()) return label;
  const title = linked ? 'Change task' : 'Link task';
  label.append(h('button', { class: 'goal-link', 'aria-label': title + ' for ' + goal.text, onclick: async () => {
    const choices = tasks.filter(t => !t.forwarded && !t.later);
    const select = h('select', { 'aria-label': 'Task for this goal' },
      h('option', { value: 'new' }, 'Create a task with the goal name'),
      choices.map(t => h('option', { value: t.id, dir: 'auto' }, t.text + (t.doneAt ? ' (done)' : ''))),
      linked ? h('option', { value: '' }, 'Remove link') : null);
    const match = linked ?? choices.find(t => t.text === goal.text);
    if (match) select.value = choices.includes(match) ? String(match.id) : '';
    const saved = await taskTargetDialog(goal.text, title,
      [select, h('p', { class: 'hint' }, 'Task progress appears beside this goal. You decide whether the goal was met.')],
      h('button', { class: 'btn primary', type: 'submit' }, 'Save'), async () => {
        const taskId = select.value === 'new' ? 'new' : Number(select.value) || null;
        await api('/goals/' + goal.id + '/task', { method: 'PUT', body: { day: goal.day, previous: goal.taskId ?? null, taskId } });
        return true;
      });
    if (saved) {
      await refresh();
      say(select.value === 'new' ? 'Task created and linked' : select.value ? 'Task linked' : 'Link removed');
    }
  } }, icon('link'), title));
  return label;
}

function goalsCard(dayKeyValue, goals, refresh, { title = "Today's goals", note, review = false, allowAdd = true, tasks } = {}) {
  const input = h('input', { type: 'text', maxlength: 200, placeholder: goals.length ? 'Another goal' : 'The one thing that would make today a good day', 'aria-label': 'New goal' });
  const draft = formDraft(drafts, 'goal:' + dayKeyValue, { text: input });
  const add = oneAtATime(async () => {
    const text = input.value.trim();
    if (!text) return;
    const clear = draft.onSuccess();
    try {
      await api('/goals', { method: 'POST', body: { day: dayKeyValue, text } });
      clear();
      await refresh();
    } catch (error) {
      handle(error);
    }
  });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  const call = async (path, options) => {
    try {
      await api(path, options);
      await refresh();
    } catch (error) {
      handle(error);
    }
  };
  const met = goals.filter((g) => g.result === 'met').length;
  return card(
    title,
    note ?? (goals.length && review ? `${met} of ${goals.length} met` : goals.length ? null : 'What you want to get done'),
    goals.length
      ? h(
          'ul',
          { class: 'list' },
          goals.map((goal) =>
            h(
              'li',
              { class: 'goal' },
              goalLabel(goal, tasks, refresh),
              review || goal.result
                ? h(
                    'span',
                    { class: 'seg', role: 'group', 'aria-label': `How it went: ${goal.text}` },
                    RESULTS.map(([value, label]) =>
                      h('button', {
                        type: 'button',
                        class: goal.result === value ? `on ${value}` : '',
                        'aria-pressed': String(goal.result === value),
                        onclick: () => call(`/goals/${goal.id}`, { method: 'PATCH', body: { result: goal.result === value ? null : value } }),
                      }, label),
                    ),
                  )
                : null,
              h('button', { class: 'icon-btn', title: 'Delete goal', 'aria-label': `Delete ${goal.text}`, onclick: () => call(`/goals/${goal.id}`, { method: 'DELETE' }) }, '×'),
            ),
          ),
        )
      : h('p', { class: 'empty' }, allowAdd ? 'No goals set yet.' : 'No goals were set for this day.'),
    allowAdd ? h('div', { class: 'add-row' }, input, h('button', { class: 'btn', onclick: add }, 'Add')) : null,
  );
}

/** Last night's sleep: what was logged, or the estimate to confirm or correct. */
function sleepCard(day, refresh, { title = 'Last night' } = {}) {
  const { night, naps, napMs } = day.sleep;
  const bedInput = h('input', { type: 'time', value: night ? clock(night.start) : '23:30', 'aria-label': 'Went to sleep' });
  const wakeInput = h('input', { type: 'time', value: night ? clock(night.end) : '07:00', 'aria-label': 'Woke up' });
  const logSleep = oneAtATime(async (start, end) => {
    try {
      await api('/entries', { method: 'POST', body: { start, end, label: 'Sleep', category: 'sleep' } });
      say('Sleep logged');
      await refresh();
    } catch (error) {
      handle(error);
    }
  });
  const fromInputs = () => {
    // A bedtime after noon was the evening before.
    const [bh] = bedInput.value.split(':').map(Number);
    const start = onDay(bh >= 12 ? shiftDay(day.date, -1) : day.date, bedInput.value);
    const end = onDay(day.date, wakeInput.value);
    if (end <= start) return say('Waking up has to come after going to sleep', true);
    if (end > Date.now()) return say("That's still to come", true);
    return logSleep(start, end);
  };
  const form = h(
    'div',
    { class: 'sleep-form', hidden: night?.source === 'estimated' ? true : undefined },
    h('span', {}, 'Slept from'), bedInput, h('span', {}, 'to'), wakeInput,
    h('button', { class: 'btn primary', onclick: fromInputs }, 'Log sleep'),
  );
  // The band's night, when it's this night (or nothing else is known): no logging or confirming.
  const band = day.bandSleep && (!night || (night.start < day.bandSleep.end && night.end > day.bandSleep.start)) ? day.bandSleep : null;
  let body;
  if (band) {
    body = [
      h('div', { class: 'sleep-line' }, minutes(band.asleepMin), h('small', {}, 'asleep'), ' ', h('span', { class: 'badge accent' }, 'from your Fitbit')),
      night && night.source === 'logged' && (Math.abs(night.start - band.start) > 5 * 60_000 || Math.abs(night.end - band.end) > 5 * 60_000)
        ? h('p', { class: 'hint' }, `You logged ${span(night.start, night.end)}; the band saw ${span(band.start, band.end)}.`)
        : null,
      sleepDetail(band),
    ];
  } else if (night) {
    body = [
      h('div', { class: 'sleep-line' }, duration(night.ms), h('small', {}, `${span(night.start, night.end)}`), ' ', h('span', { class: 'badge' }, night.source === 'logged' ? 'logged' : 'estimated from the PC')),
      night.source === 'estimated'
        ? [
            h('p', { class: 'hint', style: { marginTop: '6px' } }, 'From when the PC was last used at night to when it was first used again.'),
            h('div', { class: 'row', style: { marginTop: '10px' } },
              h('button', { class: 'btn primary', onclick: () => logSleep(night.start, night.end) }, "That's right"),
              h('button', { class: 'btn', onclick: () => (form.hidden = !form.hidden) }, 'Adjust times'),
            ),
            form,
          ]
        : null,
    ];
  } else {
    body = [h('p', { class: 'hint' }, day.date === today() ? "رقيب couldn't tell when you slept. When did you?" : 'No sleep known for this night.'), form];
  }
  return card(
    title,
    napMs ? `+ ${duration(napMs)} nap${naps.length === 1 ? '' : 's'}` : null,
    body,
  );
}

// ------------------------------------------------------------------ the day's plan

/** Quick picks for a planned block: the label and the category it's held to. */
const PLAN_QUICK = [
  ['Deep work', 'work', 'projects'], ['Study', 'study', 'reports'], ['Exercise', 'exercise', 'exercise'], ['Meal', 'meal', 'meal'],
  ['Prayer', 'prayer', 'prayer'], ['Errands', 'errand', 'errand'], ['With people', 'social', 'social'], ['Entertainment', 'entertainment', 'music'], ['Rest', 'rest', 'rest'],
];
const STATUS = {
  kept: ['Kept', 'good'], partly: ['Partly', 'dawn'], missed: ['Missed', 'danger'], now: ['Now', 'accent'], upcoming: ['To come', ''],
};
/** Plan blocks are coloured by how they went, so the lane reads as plan vs actual. */
const STATUS_COLOR = { kept: 'var(--good)', partly: 'var(--dawn)', missed: 'var(--danger)', now: 'var(--accent)', upcoming: 'var(--accent)' };
/** "focus" in a plan means any focused work, whatever its category. */
const planCategoryName = (c) => (c === 'focus' ? 'any focus' : c);

/** A block's times on its day; an end at or before the start runs past midnight. */
function blockTimes(key, from, until) {
  const start = onDay(key, from);
  let end = onDay(key, until);
  if (end <= start) end = onDay(shiftDay(key, 1), until);
  return { start, end };
}

/** The plan as one bar across the day, so its shape shows at a glance. */
function planStrip(key, blocks, outcomes) {
  const from = parseDay(key);
  const to = parseDay(shiftDay(key, 1));
  const total = to - from;
  const byId = new Map((outcomes ?? []).map((o) => [o.block.id, o]));
  const now = Date.now();
  return h(
    'div',
    { class: 'plan-strip' },
    h(
      'div',
      { class: 'plan-strip-track' },
      blocks.map((b) => {
        const o = byId.get(b.id);
        const left = ((Math.max(b.start, from) - from) / total) * 100;
        const width = ((Math.min(b.end, to) - Math.max(b.start, from)) / total) * 100;
        return h('div', {
          class: `plan-chunk${o ? ` ${o.status}` : ''}`,
          style: { left: `${left}%`, width: `${width}%`, '--c': o ? STATUS_COLOR[o.status] : 'var(--accent)' },
          title: `${span(b.start, b.end)} ${b.label}${o ? ` · ${STATUS[o.status][0]}` : ''}`,
        });
      }),
      now >= from && now < to ? h('div', { class: 'plan-strip-now', style: { left: `${((now - from) / total) * 100}%` } }) : null,
    ),
    h('div', { class: 'plan-strip-axis' }, [0, 3, 6, 9, 12, 15, 18, 21, 24].map((hr) => h('span', { style: { left: `${(hr / 24) * 100}%` } }, `${pad(hr % 24)}`))),
  );
}

/**
 * Lays out a day's plan: blocks of time with what you'll do. Everything saves as you go.
 * `copyFrom` offers another day's plan as a starting point while this one is empty.
 */
let hasTemplates = false;
function templateDialog(key, blocks, refresh) {
  if (document.querySelector('dialog[open]')) return;
  const error = h('p', { class: 'capture-error', role: 'alert' });
  const name = h('input', { type: 'text', maxlength: 60, placeholder: 'Workday, Gym day…', 'aria-label': 'Template name' });
  const list = h('div', { class: 'stack' });
  const preview = h('div', { class: 'stack', 'aria-live': 'polite' });
  const guard = (action) => oneAtATime(async () => {
    error.textContent = '';
    try { await action(); } catch (e) {
      if (e instanceof SignedOut) { dialog.close(); return handle(e); }
      error.textContent = e.message;
    }
  });
  const load = async (selected) => {
    const templates = await api('/templates');
    preview.replaceChildren();
    if (!templates.length) {
      list.replaceChildren(h('p', { class: 'hint' }, blocks.length ? 'Save this plan to use its blocks on another day.' : 'Add blocks to a day and save it as your first template.'));
      return;
    }
    const picker = h('select', { 'aria-label': 'Saved templates' }, templates.map((t) => h('option', { value: t.id }, t.name)));
    if (selected) picker.value = String(selected);
    const url = () => '/templates/' + picker.value + '?day=' + key;
    const show = async () => {
      const path = url();
      preview.replaceChildren();
      const result = await api(path);
      if (path !== url() || !picker.isConnected) return;
      const choices = [];
      const apply = h('button', { class: 'btn primary', onclick: guard(async () => {
        const selected = choices.filter((c) => c.checked).map((c) => Number(c.value));
        const { added } = await api(path, { method: 'POST', body: { selected } });
        if (!added.length) {
          await show();
          error.textContent = 'The plan changed. Check the updated preview.';
          return;
        }
        dialog.close();
        say(`Added ${added.length} of ${selected.length} selected blocks`);
        await refresh();
      }) });
      const count = () => {
        const n = choices.filter((input) => input.checked).length;
        apply.disabled = !n;
        apply.textContent = n ? 'Add ' + n + (n === 1 ? ' block' : ' blocks') : 'No blocks selected';
      };
      const rows = result.blocks.map((b) => {
        const past = b.start < Date.now();
        const choice = h('input', { type: 'checkbox', value: b.index, disabled: !!b.reason, checked: !b.reason && !past, onchange: count });
        choices.push(choice);
        return h('label', { class: 'template-block' }, choice,
          h('span', { class: 'grow' }, h('bdi', { dir: 'auto' }, b.label),
            h('small', {}, span(b.start, b.end), dayKey(b.end) === key ? '' : ' · next day',
              b.reason ? ' · ' + b.reason : past ? ' · already started' : '')));
      });
      count();
      preview.replaceChildren(h('div', {}, rows), apply);
    };
    picker.onchange = () => show().catch(handle);
    list.replaceChildren(h('div', { class: 'row' }, picker,
      h('button', { class: 'btn ghost danger sm', onclick: guard(async () => {
        if (!confirm('Delete the template “' + picker.selectedOptions[0].textContent + '”? Plans already made will stay.')) return;
        await api('/templates/' + picker.value, { method: 'DELETE' });
        await load();
      }) }, 'Delete template')));
    await show();
  };
  const save = guard(async () => {
    if (!name.value.trim()) { name.focus(); throw new Error('Name the template first.'); }
    const made = await api('/templates', { method: 'POST', body: { day: key, name: name.value.trim() } });
    name.value = '';
    await load(made.id);
    say('Template saved');
  });
  name.onkeydown = (e) => { if (e.key === 'Enter') save(); };
  const dialog = h('dialog', { class: 'task-dialog templates', 'aria-labelledby': 'templates-title' },
    h('div', { class: 'stack' },
      h('header', {}, h('h2', { id: 'templates-title' }, 'Day templates'),
        h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => dialog.close() }, icon('close'))),
      blocks.length ? h('div', {}, h('p', { class: 'hint' }, 'Save the current plan · ' + shortDay(key)),
        h('div', { class: 'row' }, name, h('button', { class: 'btn soft', onclick: save }, 'Save template'))) : null,
      h('p', { class: 'hint' }, 'Preview for ' + shortDay(key) + '. Existing blocks stay in place.'),
      list, error, preview));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  guard(() => load())();
}

function planEditor(key, blocks, refresh, categories, { title = 'Plan the day', note, copyFrom, outcomes } = {}) {
  const call = async (path, options, message, onSaved) => {
    try {
      await api(path, options);
      onSaved?.();
      if (message) say(message);
      await refresh();
    } catch (error) {
      handle(error);
    }
  };
  const categorySelect = (value) =>
    h(
      'select',
      { 'aria-label': 'Category' },
      h('option', { value: '' }, 'Category'),
      h('option', { value: 'focus', selected: value === 'focus' }, 'any focus'),
      categories.map((c) => h('option', { value: c, selected: value === c }, c)),
    );

  const rows = blocks.map((b) => {
    const startInput = h('input', { type: 'time', value: clock(b.start), 'aria-label': 'From' });
    const endInput = h('input', { type: 'time', value: clock(b.end), 'aria-label': 'Until' });
    const label = h('input', { type: 'text', dir: 'auto', value: b.label, 'aria-label': 'What you plan to do' });
    const category = categorySelect(b.category);
    category.value = b.category ?? '';
    const fixed = h('input', { type: 'checkbox', checked: b.fixed, 'aria-label': 'Fixed time for ' + b.label });
    const before = () => [startInput.value, endInput.value, label.value.trim(), category.value, fixed.checked].join('|');
    const initial = before();
    const save = oneAtATime(async () => {
      if (before() === initial) return;
      if (!label.value.trim()) return say('Say what you plan to do', true);
      await call(`/plan/${b.id}`, { method: 'PUT', body: { ...blockTimes(key, startInput.value, endInput.value), label: label.value.trim(), category: category.value || null, fixed: fixed.checked } });
    });
    const row = h(
      'li',
      { class: 'plan-row' },
      startInput, h('span', { class: 'to' }, '–'), endInput, label, category,
      h('label', { class: 'row hint' }, fixed, 'Fixed time'),
      h('button', { class: 'icon-btn', title: 'Remove block', 'aria-label': `Remove ${b.label}`, onclick: () => call(`/plan/${b.id}`, { method: 'DELETE' }) }, '×'),
    );
    // Saves once you leave the row, so typing a time doesn't redraw the page under you.
    row.addEventListener('focusout', (e) => !row.contains(e.relatedTarget) && save());
    category.addEventListener('change', save);
    fixed.addEventListener('change', save);
    label.addEventListener('keydown', (e) => e.key === 'Enter' && save());
    return row;
  });

  // The next block starts where the last one ends, or at the next half hour today.
  const last = blocks.at(-1);
  const startDefault = (() => {
    if (last && dayKey(last.end) === key) return clock(last.end);
    if (key === today()) {
      const d = new Date(Date.now() + 30 * 60000);
      d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
      return dayKey(d.getTime()) === key ? clock(d.getTime()) : '23:00';
    }
    return '09:00';
  })();
  const [sh, sm] = startDefault.split(':').map(Number);
  const startInput = h('input', { type: 'time', value: startDefault, 'aria-label': 'From' });
  const endInput = h('input', { type: 'time', value: `${pad((sh + 1) % 24)}:${pad(sm)}`, 'aria-label': 'Until' });
  const label = h('input', { type: 'text', dir: 'auto', maxlength: 200, placeholder: 'What will you do?', 'aria-label': 'What you plan to do' });
  const category = categorySelect(null);
  const draft = formDraft(drafts, 'plan:' + key, { label, category, start: startInput, end: endInput });
  const add = oneAtATime(async () => {
    const text = label.value.trim();
    if (!text) {
      label.focus();
      return say('Say what you plan to do', true);
    }
    if (!startInput.value || !endInput.value) return say('Choose both times', true);
    await call('/plan', { method: 'POST', body: { day: key, ...blockTimes(key, startInput.value, endInput.value), label: text, category: category.value || null } }, null, draft.onSuccess());
  });
  label.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  const chips = PLAN_QUICK.map(([text, cat, ic]) =>
    h('button', {
      class: 'chip' + (label.value === text && category.value === cat ? ' on' : ''),
      type: 'button',
      onclick: (e) => {
        label.value = text;
        category.value = cat;
        draft.remember();
        for (const chip of e.currentTarget.parentElement.children) chip.classList.toggle('on', chip === e.currentTarget);
        label.focus();
      },
    }, icon(ic), text),
  );

  const plannedMs = blocks.reduce((s, b) => s + (b.end - b.start), 0);
  return card(
    title,
    note ?? (blocks.length ? `${blocks.length} block${blocks.length === 1 ? '' : 's'} · ${duration(plannedMs)} planned` : 'What you’ll do, and when'),
    hasTemplates ? h('button', { class: 'btn soft sm', style: { marginBottom: '10px' }, onclick: () => templateDialog(key, blocks, refresh) }, icon('plan'), 'Day templates') : null,
    blocks.length ? planStrip(key, blocks, outcomes) : null,
    blocks.length ? h('ul', { class: 'list plan-list' }, rows) : h('p', { class: 'empty' }, 'Nothing planned yet. Add the day’s main blocks: work, study, the gym, time with people.'),
    !blocks.length && copyFrom?.count
      ? h('div', { class: 'row', style: { marginTop: '10px' } },
          h('button', { class: 'btn soft sm', onclick: () => call('/plan/copy', { method: 'POST', body: { from: copyFrom.day, to: key } }, 'Plan copied: adjust what’s different') },
            icon('arrowin'), `Start from ${copyFrom.label} (${copyFrom.count} block${copyFrom.count === 1 ? '' : 's'})`))
      : null,
    h('div', { class: 'chips plan-chips' }, chips),
    h('div', { class: 'plan-form' }, startInput, h('span', { class: 'to' }, 'to'), endInput, label, category, h('button', { class: 'btn primary', onclick: add }, icon('plus'), 'Add')),
  );
}

/** The day whose "Change the plan" is open. Every change redraws the page, so this keeps it open until Finish. */
let planEditing = null;

function adjustDialog(day, editPlan, refresh) {
  const blocks = day.plan.filter((b) => !b.fixed && b.end > Date.now() + 60000);
  if (!blocks.length) return editPlan();
  const tomorrow = shiftDay(day.date, 1);
  const choose = h('select', { 'aria-label': 'Block to shorten' },
    blocks.map((b) => h('option', { value: b.id }, span(b.start, b.end) + ' · ' + b.label)));
  const start = h('input', { type: 'time', 'aria-label': 'New start today' });
  const move = h('input', { type: 'checkbox' });
  const time = h('input', { type: 'time', 'aria-label': 'Start tomorrow', disabled: true });
  const result = h('div', { class: 'change-preview', role: 'status' });
  const error = h('p', { class: 'capture-error', role: 'alert' });
  const next = h('p', { class: 'hint' });
  const endpoint = () => '/plan/' + choose.value + '/adjust';
  let ready, ticket = 0;
  const apply = h('button', { class: 'btn primary', disabled: true, onclick: oneAtATime(async () => {
    if (!ready) return;
    apply.disabled = true;
    try {
      await api(endpoint(), { method: 'PUT', body: ready });
      dialog.close();
      await refresh();
      say('Plan adjusted');
    } catch (e) { error.textContent = e.message; }
  }) }, 'Apply changes');
  async function preview() {
    const turn = ++ticket;
    ready = null;
    apply.disabled = true;
    time.disabled = !move.checked;
    result.replaceChildren();
    error.textContent = '';
    const body = { start: onDay(day.date, start.value), tomorrow: move.checked ? onDay(tomorrow, time.value) : null };
    if (!start.value || clock(body.start) !== start.value || (move.checked && (!time.value || clock(body.tomorrow) !== time.value))) {
      error.textContent = 'Choose a valid local time.';
      return;
    }
    try {
      const { original, revised, extra, version } = await api(endpoint(), { method: 'POST', body });
      if (ticket !== turn) return;
      const line = (label, b) => h('div', {}, h('span', {}, label), h('b', { class: 'num' }, span(b.start, b.end) + ' · ' + duration(b.end - b.start)));
      result.append(line('Original', original), line('Today', revised));
      if (extra) result.append(line('Tomorrow', extra));
      else result.append(h('p', { class: 'hint' }, duration(revised.start - original.start) + ' left unscheduled.'));
      ready = { ...body, version };
      apply.disabled = false;
    } catch (e) { if (turn === ticket) error.textContent = e.message; }
  }
  function reset() {
    const b = blocks[choose.selectedIndex];
    const later = day.plan.find((other) => other.start >= b.end);
    next.textContent = later ? 'Next · ' + clock(later.start) + ' ' + later.label + (later.fixed ? ' · fixed' : '') : 'No later blocks today.';
    const delay = Math.min(15, Math.max(1, Math.floor((b.end - b.start) / 120000)));
    start.value = clock(Math.max(Math.ceil(Date.now() / 60000) * 60000, b.start < Date.now() ? b.start + 60000 : b.start + delay * 60000));
    time.value = clock(b.start);
    preview();
  }
  choose.onchange = reset;
  start.oninput = time.oninput = move.onchange = preview;
  const dialog = h('dialog', { class: 'task-dialog templates', 'aria-label': 'Adjust remaining time' },
    h('div', { class: 'stack' }, h('h2', {}, 'Adjust remaining time'),
      h('p', { class: 'hint' }, 'Only the selected block changes. Fixed times and finished blocks stay in place.'),
      choose, next, h('label', { class: 'field' }, h('span', {}, 'New start today'), start),
      h('label', { class: 'template-block' }, move, 'Move the difference to tomorrow'), time,
      result, error,
      h('div', { class: 'capture-actions' }, h('button', { class: 'btn', onclick: () => dialog.close() }, 'Keep my plan'), apply),
      h('button', { class: 'btn ghost', onclick: () => { dialog.close(); editPlan(); } }, 'Edit all blocks and fixed times')));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
  reset();
}

function planHistory(day, refresh, latestOnly = false) {
  const changes = day.planChanges ?? [];
  const canUndo = (c) => day.date === today() && c.undoable && c.original.end > day.now;
  const rows = latestOnly ? changes.filter(canUndo).slice(0, 1) : changes;
  if (!rows.length) return null;
  return h('div', { class: 'plan-history' }, rows.map((c) =>
    h('div', { class: 'row' },
      h('span', { class: 'grow' }, h('bdi', {}, c.original.label), ' · ', h('s', {}, span(c.original.start, c.original.end)),
        ' → ', span(c.revised.start, c.revised.end), c.moved ? ' · ' + shortDay(c.moved.day) + ' ' + span(c.moved.start, c.moved.end) : ''),
      canUndo(c) ? h('button', { class: 'btn sm', onclick: oneAtATime(async () => {
        try { await api('/plan-changes/' + c.id + '/undo', { method: 'POST' }); await refresh(); say('Original plan restored'); }
        catch (e) { handle(e); }
      }) }, 'Undo change') : null)));
}

/** Each planned block next to what actually filled its time. */
function planVsActualCard(day, refresh, { title = 'Plan vs what happened', editable = false, copyFrom } = {}) {
  const pc = day.planComparison;
  const summary = pc.share === null
    ? `${pc.blocks.length} block${pc.blocks.length === 1 ? '' : 's'} · nothing started yet`
    : [`${Math.round(pc.share * 100)}% as planned`, pc.kept ? `${pc.kept} kept` : null, pc.partly ? `${pc.partly} partly` : null, pc.missed ? `${pc.missed} missed` : null].filter(Boolean).join(' · ');
  const items = pc.blocks.map((o) => {
    const b = o.block;
    const [word, tone] = STATUS[o.status];
    const blockMs = b.end - b.start;
    const did = o.actual.slice(0, 3).map((a) => h('span', { class: a.kept ? 'did kept' : 'did' }, a.kept ? '✓ ' : '', `${a.name} ${duration(a.ms)}`));
    if (o.unknownMs >= 60000) did.push(h('span', { class: 'did unknown' }, `not logged ${duration(o.unknownMs)}`));
    return h(
      'li',
      { class: 'pva' },
      h('div', { class: 'pva-top' },
        h('span', { class: 'time' }, span(b.start, b.end), b.fixed ? ' · Fixed' : ''),
        h('span', { class: 'grow', dir: 'auto' }, h('strong', {}, b.label), b.category ? h('span', { class: 'time' }, ` · ${planCategoryName(b.category)}`) : null),
        h('span', { class: `badge ${tone}` }, word),
      ),
      o.elapsedMs
        ? h('div', { class: 'pva-bar', title: `${duration(o.keptMs)} of ${duration(blockMs)} as planned` },
            h('b', { class: 'kept', style: { width: `${(o.keptMs / blockMs) * 100}%`, background: 'var(--good)' } }),
            h('b', { class: 'other', style: { width: `${((o.elapsedMs - o.keptMs) / blockMs) * 100}%` } }))
        : null,
      did.length ? h('div', { class: 'pva-did' }, h('span', { class: 'time' }, 'Did: '), did) : null,
    );
  });
  const editor = editable ? h('div', { class: 'pva-edit' }, planEditor(day.date, day.plan, refresh, day.entryCategories, { title: 'Change the plan', copyFrom })) : null;
  const openRow = h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'btn sm', onclick: () => showEditor(true) }, 'Change the plan'));
  const finish = h('button', { class: 'btn primary', onclick: () => showEditor(false) }, 'Finish');
  // Pressing Finish also leaves the row being edited, which saves it and redraws the page
  // before the click lands. Note it on the press, so that redraw already comes back closed.
  finish.addEventListener('mousedown', () => (planEditing = null));
  const showEditor = (open) => {
    planEditing = open ? day.date : null;
    editor.hidden = !open;
    openRow.hidden = open;
  };
  if (editor) {
    editor.append(h('div', { class: 'row', style: { marginTop: '12px', justifyContent: 'flex-end' } }, finish));
    showEditor(planEditing === day.date || !!drafts.get('plan:' + day.date));
  }
  const plan = card(
    title,
    summary,
    planStrip(day.date, day.plan, pc.blocks),
    h('ul', { class: 'list' }, items),
    fold('Original times and adjustments', planHistory(day, refresh)),
    editor ? [openRow, editor] : null,
  );
  if (editor) plan.openEditor = () => showEditor(true);
  return plan;
}

// ------------------------------------------------------------------ pages

let priority;
try { priority = JSON.parse(localStorage.getItem('raqib.priority')); } catch {}

function isPriority(task) {
  return priority?.day === task.day && priority?.id === task.id;
}

function savePriority(task) {
  priority = task ? { day: task.day, id: task.id } : null;
  try { localStorage.setItem('raqib.priority', JSON.stringify(priority)); } catch {}
}

// Leave open forms, scroll position and any running focus session alone.
function refreshPriority() {
  for (const node of main.querySelectorAll('[data-priority]')) node.refreshPriority();
}

function pinTask(task) {
  return priorityButton(() => task, task.text);
}

function priorityButton(resolve, label) {
  const task = resolve();
  if (!task || !actionable(task) || task.day !== today()) return null;
  const button = h('button', { type: 'button', class: 'icon-btn pin', 'data-priority': true,
    onclick: () => {
      const current = resolve();
      if (current.day !== today()) return say('The day changed. Refresh to see today’s tasks.', true);
      savePriority(isPriority(current) ? null : current);
      refreshPriority();
      say(priority ? 'Pinned as today’s priority' : 'Priority unpinned');
    },
  }, icon('pin'));
  button.refreshPriority = () => {
    const chosen = isPriority(resolve());
    button.title = chosen ? 'Unpin' : 'Pin as priority';
    button.setAttribute('aria-label', button.title + ': ' + label);
    button.setAttribute('aria-pressed', String(chosen));
  };
  button.refreshPriority();
  return button;
}

function fold(label, ...content) {
  const items = content.flat().filter(Boolean);
  if (!items.length) return null;
  return h('details', { class: 'daily-fold' }, h('summary', {}, label), h('div', { class: 'stack' }, items));
}

// Keep only the layout preference across visits. The contents always come
// from the selected day, including when the page refreshes in the background.
function todaySection(id, symbol, title, detail, ...cards) {
  const key = 'raqib.today.' + id;
  const section = fold(h('span', { class: 'section-label' }, icon(symbol),
    h('span', {}, title, h('small', {}, detail)), icon('right')), ...cards);
  if (!section) return null;
  section.classList.add('today-section');
  section.open = stored(key, ['open', 'closed'], 'closed') === 'open';
  section.addEventListener('toggle', () => {
    if (section.isConnected) remember(key, section.open ? 'open' : 'closed');
  });
  return section;
}

let hasFocusSessions = false;
let eveningSettings;
function focusTimer(session) {
  const time = h('strong', { class: 'num', role: 'timer' });
  const stop = h('button', { class: 'btn sm', onclick: oneAtATime(async () => {
    try {
      await api('/focus/' + session.id, { method: 'DELETE' });
      say('Session ended. Your task is still open.');
      await render();
    } catch (error) { handle(error); await render(); }
  }) }, 'End focus');
  const tick = () => {
    const now = Date.now();
    const seconds = Math.max(0, Math.ceil((session.ends ? session.ends - now : now - session.started) / 1000));
    time.textContent = `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}` + (session.ends ? ' left' : ' elapsed');
    if (now >= session.expires) {
      time.textContent = session.ends ? 'Timer finished' : 'Stopped after 4 hours';
      stop.replaceWith(h('button', { class: 'btn sm', onclick: () => render() }, 'Dismiss'));
      return;
    }
    setTimeout(() => { if (time.isConnected) tick(); }, 1000);
  };
  const row = h('div', { class: 'row focus-timer' }, time, stop);
  tick();
  return row;
}

function focusDialog(task, plan) {
  if (document.querySelector('dialog[open]')) return;
  const { minutes, until } = focusWindow(plan, Date.now());
  const suggested = minutes || 25;
  const options = [...new Set([suggested, 15, 25, 50, 90])].sort((a, b) => a - b);
  const length = h('select', { 'aria-label': 'Duration' },
    options.map(n => h('option', { value: n, selected: n === suggested }, n + (n === 1 ? ' minute' : ' minutes'))),
    h('option', { value: '' }, 'Open-ended (up to 4 hours)'));
  const fit = h('p', { class: 'hint', role: 'status' });
  const describe = () => {
    if (!until) return;
    const end = Date.now() + Number(length.value) * 60000;
    fit.textContent = length.value && end <= until
      ? 'Ends at ' + clock(end) + ' · Your plan changes at ' + clock(until)
      : 'Your plan changes at ' + clock(until) + '. This session may run past it.';
  };
  length.onchange = describe;
  describe();
  const error = h('div', { role: 'alert', class: 'capture-error' });
  const start = h('button', { class: 'btn primary', onclick: oneAtATime(async () => {
    try {
      await api('/focus', { method: 'POST', body: { taskId: task.id, minutes: length.value ? Number(length.value) : null } });
      dialog.close();
      await render();
    } catch (e) { error.textContent = e.message; }
  }) }, 'Start focus');
  const dialog = h('dialog', { class: 'task-dialog templates', 'aria-label': 'Focus session' },
    h('div', { class: 'stack' },
      h('h2', {}, 'Focus session'), h('p', { dir: 'auto' }, task.text), length, until ? fit : null,
      h('p', { class: 'hint' }, 'Routine check-ins wait until you finish. Scheduled reminders still arrive. Ending a session leaves the task open.'),
      error, h('div', { class: 'capture-actions' }, h('button', { class: 'btn', onclick: () => dialog.close() }, 'Cancel'), start)));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

function todayFocus(day, refresh, editPlan, addTask) {
  const session = day.session;
  const { task, pinned, active, next, nextFixed } = currentFocus(day, session ? { day: day.date, id: session.taskId } : priority);
  const canFocus = task && !session && hasFocusSessions;
  const { minutes } = focusWindow(day.plan, day.now);
  const complete = oneAtATime(async () => {
    try {
      await setTaskDone(task, true, refresh);
    } catch (error) { handle(error); }
  });
  const schedule = (caption, block, time) => h('div', { class: 'focus-line' },
    h('span', {}, caption), h('bdi', { dir: 'auto' }, block.label, block.fixed && caption !== 'Fixed' ? ' · Fixed' : ''), h('time', {}, time));
  const focus = h('section', { class: 'focus-card', 'aria-label': 'Today at a glance' },
    h('div', { class: 'focus-label' }, icon(pinned ? 'pin' : 'today'), session ? 'Focusing' : pinned ? 'Main priority' : task ? 'Next task' : 'Today'),
    h('h2', { dir: 'auto' }, session?.text ?? task?.text ?? (day.tasks.some(t => t.forwarded || t.later) ? 'No tasks left for today' : day.tasks.length ? 'All tasks done' : 'What comes first?')),
    task?.target ? h('a', { class: 'focus-target', href: '#projects/' + task.target.projectId },
      icon('link'), h('bdi', {}, task.target.project + ' · ' + task.target.title),
      task.target.todayTarget !== null && task.target.total !== null
        ? ' · ' + task.target.doneToday + ' of ' + amountText(task.target.todayTarget, task.target.unit) + ' today' : null) : null,
    task && taskNotes && (!session || pinned) ? h('button', {
      class: 'resume-step', onclick: () => taskDialog(task),
      'aria-label': task.resumeNote ? 'Edit resume note' : 'Add next step',
      'aria-describedby': task.resumeNote ? 'focus-note' : null,
    }, icon(task.resumeNote ? 'arrowin' : 'plus'), h('bdi', { id: 'focus-note', dir: 'auto' }, task.resumeNote || 'Add next step')) : null,
    session ? focusTimer(session) : null,
    h('div', { class: 'row' },
      canFocus ? h('button', { class: 'btn primary', onclick: () => focusDialog(task, day.plan) }, icon('today'), minutes ? 'Focus · ' + minutes + ' min' : 'Focus') : null,
      task && (!session || pinned) ? h('button', { class: canFocus ? 'btn' : 'btn primary', onclick: complete }, icon('check'), 'Mark done')
        : !session ? h('button', { class: 'btn primary', onclick: addTask }, icon('plus'), 'Add a task') : null,
      h('button', { class: 'btn ghost', onclick: () => adjustDialog(day, editPlan, refresh) }, icon('plan'), day.plan.length ? 'Adjust plan' : 'Plan today'),
    ),
    h('div', { class: 'focus-schedule' },
      active ? schedule('Now', active, duration(active.end - day.now) + ' left') : null,
      next ? schedule('Next', next, clock(next.start)) : null,
      nextFixed && nextFixed !== next ? schedule('Fixed', nextFixed, clock(nextFixed.start)) : null,
      !active && !next ? h('span', {}, day.plan.length ? 'No more planned blocks today' : 'No time blocks planned yet') : null,
    ),
    planHistory(day, refresh, true),
    day.experiment?.dates[day.date] !== undefined
      ? h('div', { class: 'trial-today' }, h('a', { href: '#week' }, 'Weekly experiment'), trialDay(day.experiment, day.date, refresh, day.experiment.title)) : null,
  );
  if (!session) {
    focus.dataset.priority = '';
    focus.refreshPriority = () => focus.replaceWith(todayFocus(day, refresh, editPlan, addTask));
  }
  return focus;
}

function breakPauseControl(day, back = false) {
  if (day.breakPauseUntil === undefined) return null;
  const paused = day.breakPauseUntil > Date.now();
  const button = h('button', { class: 'btn sm ghost', onclick: oneAtATime(async () => {
    try {
      const { until } = await api('/break-pause', { method: paused ? 'DELETE' : 'POST' });
      if (back && until) return closeOr('#today');
      await render();
      say(until ? 'Break prompts paused until ' + clock(until) + '. Reminders stay on.' : 'Break prompts resumed');
    } catch (error) { handle(error); }
  }) }, paused ? 'Resume break prompts' : 'Pause break prompts for 1 hour');
  return h('div', { class: 'row break-pause' }, paused ? h('span', { class: 'hint' }, 'Paused until ' + clock(day.breakPauseUntil)) : null, button);
}

function todayActions(day, refresh, editPlan) {
  const stateKey = 'today:' + day.date;
  const state = drafts.get(stateKey) ?? {};
  const { left } = currentFocus(day, priority);
  const focus = todayFocus(day, refresh, editPlan, () => {
    show(false);
    tasks.querySelector('input[type=text]').focus();
  });
  const tasks = tasksCard(day.date, day.tasks, refresh, {
    extra: pinTask, groupDone: true,
    redraw: () => node.replaceWith(todayActions(day, refresh, editPlan)),
  });
  tasks.id = 'today-tasks';
  const gaps = h('div', { id: 'today-gaps' });
  const undo = gapUndo(day, refresh);
  if (undo) gaps.append(undo);
  const taskTab = h('button', { 'aria-controls': tasks.id, onclick: () => show(false) },
    icon('check'), left ? `${left} task${left === 1 ? '' : 's'} left` : 'Tasks');
  const gapTab = h('button', { 'aria-controls': gaps.id, onclick: () => show(true) },
    icon(day.gaps.length || !day.privateTimes?.length ? 'today' : 'shield'),
    day.gaps.length ? `${day.gaps.length} gap${day.gaps.length === 1 ? '' : 's'} · ${duration(day.gapMs)}`
      : day.privateTimes?.length ? 'Private time' : 'No gaps');
  const picker = h('select', { 'aria-label': 'Gap to log' });
  const form = h('div');
  const choose = (gap) => {
    picker.value = String(gap.start);
    state.start = gap.start;
    form.replaceChildren(gapCard(day, gap, refresh, day.entryCategories, true));
  };
  if (day.gaps.length) {
    for (const gap of day.gaps) {
      picker.append(h('option', { value: gap.start }, `${span(gap.start, gap.end)} · ${duration(gap.ms)} · ${gap.kind === 'idle' ? 'Idle' : 'Away'}`));
    }
    picker.onchange = () => {
      choose(day.gaps[picker.selectedIndex]);
      drafts.write(stateKey, state);
    };
    gaps.append(picker, h('datalist', { id: 'life-labels' }, QUICK.map(([text]) => h('option', { value: text }))), form);
  } else {
    gaps.append(h('p', { class: 'empty' }, 'All gaps accounted for.'));
  }
  const privateList = privateTimeList(day, refresh);
  if (privateList) gaps.append(privateList);
  function show(open, gap, remember = true) {
    tasks.hidden = open;
    gaps.hidden = !open;
    taskTab.setAttribute('aria-pressed', String(!open));
    gapTab.setAttribute('aria-pressed', String(open));
    state.gaps = open;
    if (open && day.gaps.length) {
      const selected = day.gaps.find((g) => g.end > (gap?.start ?? state.start)) ?? day.gaps[0];
      choose(gap ? selected : nextOpenGap(day, state.start, drafts) ?? selected);
    }
    if (remember) drafts.write(stateKey, state);
  }
  show(Boolean(state.gaps), null, false);
  const panel = h('section', { class: 'card today-panel', 'aria-label': 'Daily actions' },
    h('div', { class: 'today-switch' }, taskTab, gapTab), tasks, gaps,
    day.breakPauseUntil > Date.now() ? breakPauseControl(day) : null);
  if (!day.breakPauseUntil && day.gaps.length) gaps.append(breakPauseControl(day) ?? '');
  const node = h('div', { class: 'today-actions' }, focus, panel);
  node.showGap = (gap) => show(true, gap);
  node.showTasks = () => show(false);
  return node;
}

async function todayPage(date) {
  const key = date ?? today();
  const [day, { projects }, before, focus] = await Promise.all([api(`/day?date=${key}`), api(`/projects?date=${key}`), api(`/plan?date=${shiftDay(key, -1)}`),
    hasFocusSessions && key === today() ? api('/focus') : null]);
  day.session = focus?.session;
  const refresh = () => render();
  const isToday = key === today();
  // The first block turns the empty planner into the plan card: keep its editor open to add the rest.
  const planFirst = () => {
    planEditing = key;
    return refresh();
  };
  const copyFrom = { day: before.day, count: before.blocks.length, label: "yesterday's plan" };
  const plan = day.plan.length
    ? planVsActualCard(day, refresh, { title: isToday ? 'Your plan so far' : 'Plan vs what happened', editable: key >= today(), copyFrom })
    : key >= today() ? planEditor(key, [], planFirst, day.entryCategories, { title: isToday ? 'Plan today' : 'Plan this day', copyFrom }) : null;
  const actions = isToday ? todayActions(day, refresh, () => {
    plan.closest('details').open = true;
    plan.openEditor?.();
    const first = plan.querySelector('input');
    (first ?? plan).scrollIntoView({ block: 'center' });
    first?.focus({ preventScroll: true });
  }) : null;
  setTopnav(key, '#today');
  const head = h(
    'div',
    { class: 'page-head' },
    h(
      'div',
      {},
      h('h1', {}, isToday ? 'Today' : longDate(key)),
      h('p', {}, [isToday ? longDate(key) : null, `${duration(day.activeMs)} on the PC`, `${duration(day.focusMs)} focused`, day.gaps.length ? `${day.gaps.length} gap${day.gaps.length === 1 ? '' : 's'} to log` : null].filter(Boolean).join(' · ')),
    ),
    allowed('evening') && key <= today() && (!isToday || (eveningSettings?.enabled && clock(day.now) >= eveningSettings.at && !day.session))
      ? h('a', { class: 'btn soft', href: isToday ? '#evening' : `#evening/${key}` }, icon('evening'), isToday ? 'Review my day' : 'Evening log') : null,
  );
  const timeline = timelineCard(day, (gap) => main.querySelector('.today-actions')?.showGap(gap));
  const goals = goalsCard(key, day.goals, refresh, { title: isToday ? "Today's goals" : 'Goals', review: true, allowAdd: key >= today(), tasks: day.tasks });
  const glance = projectsGlanceCard(key, projects);
  const notes = [quickNotesCard(day), moodSummaryCard(day, refresh), learnedCard(key, day.learned)];
  const sleep = sleepCard(day, refresh, { title: isToday ? 'Last night' : 'Sleep' });
  const activity = [multitaskCard(day), screensCard(day)];
  if (isToday) {
    const count = (n, label) => `${n} ${label}${n === 1 ? '' : 's'}`;
    const active = projects.filter((p) => p.status === 'active');
    const morning = day.checkins.find((c) => c.part === 'morning');
    const entries = day.report.entries.length;
    return [
      head,
      allowed('health') ? day.openWorkouts?.map((w) =>
        h('div', { class: 'row workout-resume' },
          h('div', { class: 'grow' }, h('strong', {}, w.name), h('div', { class: 'hint' }, `${w.sets} ${w.sets === 1 ? 'set' : 'sets'} logged today`)),
          h('a', { class: 'btn soft sm', href: `#health/${key}/${w.planDayId}` }, 'Resume workout'))) : null,
      actions,
      timeline,
      h('div', { class: 'grid cols-2 today-sections' },
        h('div', { class: 'stack' },
          todaySection('plan', 'plan', 'Plan and goals', count(day.plan.length, 'block') + ' · ' + count(day.goals.length, 'goal'), plan, goals),
          todaySection('projects', 'projects', 'Projects and targets', `${active.filter(answeredToday).length} of ${active.length} reviewed`, glance)),
        h('div', { class: 'stack' },
          todaySection('activity', 'reports', 'Time log and activity', `${entries} ${entries === 1 ? 'entry' : 'entries'} · ${duration(day.report.trackedMs)} recorded`,
            entriesCard(day, refresh), dayStats(day), categoriesCard(day), activity),
          todaySection('notes', 'morning', 'Check-ins, notes and sleep',
            morning?.mood && morning?.energy ? `${moodWord(morning.mood)} · Energy ${morning.energy}/5` : 'Check in for the morning', notes, sleep))),
    ];
  }
  if (key < today()) return [
    head, dayStats(day),
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'stack' },
        gapsCard(day, refresh),
        reviewSection(key, 'past-plan', 'plan', 'Plan and goals', day.plan.length + ' blocks · ' + day.goals.length + ' goals', plan, goals),
        reviewSection(key, 'past-tasks', 'check', 'Tasks and projects', day.tasks.filter(t => t.doneAt !== null).length + ' of ' + day.tasks.length + ' tasks done',
          tasksCard(key, day.tasks, refresh), glance)),
      h('div', { class: 'stack' },
        reviewSection(key, 'past-notes', 'morning', 'Check-ins, notes and sleep', 'Review this day', notes, sleep),
        reviewSection(key, 'past-activity', 'reports', 'Time log and activity', duration(day.report.trackedMs) + ' recorded', entriesCard(day, refresh), activity, categoriesCard(day)))),
    h('div', { class: 'history-timeline' }, timeline),
  ];
  return [
    head,
    dayStats(day),
    timeline,
    h(
      'div',
      { class: 'grid cols-2', style: { marginTop: '16px' } },
      h('div', { class: 'stack' }, gapsCard(day, refresh), entriesCard(day, refresh)),
      h('div', { class: 'stack' }, plan, notes, goals, glance, sleep, tasksCard(key, day.tasks, refresh), activity, categoriesCard(day)),
    ),
  ];
}

function moveToTomorrow(task, refresh) {
  if (!eveningCarry || task.day !== today() || !actionable(task)) return null;
  return h('button', { class: 'btn sm soft tomorrow-action', 'aria-label': 'Move to tomorrow: ' + task.text,
    onclick: oneAtATime(async () => {
      try {
        await api('/tasks/' + task.id + '/schedule', { method: 'POST', body: { from: task.day, to: shiftDay(task.day, 1) } });
        if (isPriority(task)) savePriority(null);
        await refresh();
        say('Moved to tomorrow. The original stays in your history.');
      } catch (e) { handle(e); }
    }),
  }, icon('plan'), 'Tomorrow');
}

// Keep expanded sections through a save, scoped to this date and tab.
function reviewSection(day, id, symbol, title, subtitle, ...items) {
  const section = fold(h('span', { class: 'section-label' }, icon(symbol),
    h('span', {}, title, h('small', {}, subtitle)), icon('right')), ...items);
  if (!section) return null;
  const key = 'review:' + day + ':' + id;
  section.classList.add('today-section');
  section.open = Boolean(drafts.get(key));
  section.ontoggle = () => {
    if (section.isConnected) drafts.write(key, section.open || null);
  };
  return section;
}

async function eveningPage(date) {
  const key = date ?? today();
  const next = shiftDay(key, 1);
  // Planning the next day: tonight for tomorrow, or this morning for today if last night's log was skipped.
  const planNext = next >= today();
  const [day, { projects }, nextPlan] = await Promise.all([api(`/day?date=${key}&pending=1`), api(`/projects?date=${key}`), planNext ? api(`/plan?date=${next}`) : null]);
  const refresh = () => render();
  const done = day.tasks.filter((t) => t.doneAt !== null).length;
  const activeProjects = projects.filter((p) => p.status === 'active');
  const progress = h('span', { 'aria-live': 'polite' });
  const projectCount = h('span');
  const projectReview = eveningProjectsCard(key, activeProjects, (n) => {
    progress.textContent = ` ${n} of ${activeProjects.length} ${activeProjects.length === 1 ? 'project' : 'projects'} reviewed.`;
    projectCount.textContent = n === activeProjects.length ? 'All reviewed' : (activeProjects.length - n) + ' left to review';
  });
  const openGoals = day.goals.filter((g) => g.result === null);
  const rated = day.checkins.some((c) => c.part === 'evening' && c.energy && c.mood);
  const review = checkinCard(key, 'evening', day.checkins, refresh, { withNote: true, notePrompt: 'What affected your day, good or bad? (optional)' });
  const goalReview = (goals) => goals.length ? goalsCard(key, goals, refresh, { title: 'How did your goals go?', review: true, allowAdd: false, tasks: day.tasks }) : null;
  const finish = () => h('button', { class: 'btn primary', onclick: oneAtATime(async () => {
    const results = await Promise.all([...main.querySelectorAll('.note-editor')].map(editor => editor.flush()));
    if (results.every(Boolean)) closeOr('#today');
    else say('A note is still unsaved. Please try again.', true);
  }) }, icon('check'), 'Finish my day');
  const taskCount = h('span', { 'data-open-count': '' }, day.tasks.filter(actionable).length + ' open');
  const eveningTasks = tasksCard(key, day.tasks, refresh, {
    title: 'Tasks', groupDone: true, extra: task => moveToTomorrow(task, refresh),
  });
  setTopnav(key, '#evening');
  return [
    h(
      'section',
      { class: 'card hero dusk', style: { marginBottom: '16px' } },
      h('h1', {}, key === today() ? 'How did today go?' : `Log ${longDate(key)}`),
      h(
        'p',
        {},
        `You were active on the PC for ${duration(day.activeMs)}, ${duration(day.focusMs)} of it focused.`,
        h('span', { 'data-task-summary': '' }, day.tasks.length ? ` You finished ${done} of ${day.tasks.length} tasks.` : ''),
        progress,
        day.gaps.length ? ` ${duration(day.gapMs)} still unlogged.` : ' All time accounted for.',
      ),
      h('div', { class: 'row daily-shortcuts' },
        finish(),
        key === today() ? h('button', { class: 'btn', onclick: () => taskDialog(null, next) }, icon('plus'), 'First step for tomorrow') : null,
        h('a', { class: 'btn ghost', href: '#today' }, 'Finish later')),
    ),
    h(
      'div',
      { class: 'grid cols-2' },
      h(
        'div',
        { class: 'stack' },
        day.gaps.length || lastGap?.date === key ? reviewSection(key, 'gaps', 'today', 'Time to log',
          day.gaps.length ? day.gaps.length + (day.gaps.length === 1 ? ' gap · ' : ' gaps · ') + duration(day.gapMs) : 'All accounted for', gapsCard(day, refresh)) : privateTimeList(day, refresh),
        reviewSection(key, 'tasks', 'check', 'Tasks', taskCount, eveningTasks),
        reviewSection(key, 'goals', 'plan', 'Goals', openGoals.length ? openGoals.length + ' to review' : 'All reviewed',
          goalReview(openGoals), fold('Saved answers', goalReview(day.goals.filter(g => g.result !== null)))),
        reviewSection(key, 'projects', 'projects', 'Projects', projectCount, projectReview),
        quickNotesCard(day, true),
      ),
      h(
        'div',
        { class: 'stack' },
        rated ? reviewSection(key, 'feelings', 'evening', 'Evening check-in', 'Saved · Edit ratings or note', review) : review,
        reviewSection(key, 'notes', 'reports', 'Reflect on the day', 'Notes, activity and plan review',
          learnedCard(key, day.learned), entriesCard(day, refresh),
          day.plan.length ? planVsActualCard(day, refresh, { title: 'Your plan vs what happened' }) : null, multitaskCard(day)),
      ),
    ),
    h('div', { style: { marginTop: '16px' } }, fold('See the timeline', timelineCard(day))),
    planNext
      ? h('div', { class: 'grid', style: { marginTop: '16px' } },
          reviewSection(key, 'tomorrow', 'plan', next === today() ? 'Plan today' : 'Plan tomorrow',
            longDate(next) + ' · ' + nextPlan.blocks.length + ' planned blocks', planEditor(next, nextPlan.blocks, refresh, day.entryCategories, {
            title: next === today() ? 'Plan today' : `Plan tomorrow, ${longDate(next)}`,
            note: nextPlan.blocks.length ? undefined : 'A few minutes now, so the morning starts with a plan',
            copyFrom: { day: key, count: day.plan.length, label: next === today() ? "yesterday's plan" : "today's plan" },
          })))
      : null,
    new Date(parseDay(key)).getDay() === 0 ? h('div', { class: 'footer-actions' },
      h('a', { class: 'btn big', href: `#week/${key}` }, 'Review the week')) : null,
  ];
}

async function morningPage() {
  const key = today();
  const yesterday = shiftDay(key, -1);
  const [day, past, { projects }, { projects: pastProjects }, later] = await Promise.all([
    api(`/day?date=${key}`),
    api(`/day?date=${yesterday}`),
    api(`/projects?date=${key}`),
    api(`/projects?date=${yesterday}`),
    api('/tasks/later'),
  ]);
  const refresh = () => render();
  const unfinished = past.tasks.filter((t) => t.doneAt === null && !t.forwarded && !t.later && !day.tasks.some((n) => n.text === t.text));
  const hour = new Date().getHours();
  const returning = day.lastCheckin && day.lastCheckin <= shiftDay(key, -4) && !day.checkins.length;
  const greeting = returning ? 'Welcome back' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const r = past.report;
  const pastDone = past.tasks.filter((t) => t.doneAt !== null).length;

  const top = r.totals.filter((t) => t.category !== 'idle').slice(0, 4);
  const yesterdayCard = card(
    `Yesterday, ${longDate(yesterday)}`,
    null,
    h(
      'div',
      { class: 'stats', style: { marginBottom: '12px' } },
      stat('Active on the PC', duration(past.activeMs)),
      stat('Focused', duration(past.focusMs)),
      stat('Tasks done', past.tasks.length ? `${pastDone}/${past.tasks.length}` : '—'),
      past.goals.length ? stat('Goals met', `${past.goals.filter((g) => g.result === 'met').length}/${past.goals.length}`) : null,
      past.planComparison.share !== null
        ? stat('Plan kept', `${Math.round(past.planComparison.share * 100)}%`, `${past.planComparison.kept} of ${past.planComparison.blocks.length} block${past.planComparison.blocks.length === 1 ? '' : 's'} kept`)
        : null,
      (() => {
        const moods = past.checkins.map((c) => c.mood).filter(Boolean);
        return moods.length ? stat('Mood', ratingText(MOODS, moods.reduce((a, b) => a + b, 0) / moods.length)) : stat('Background sound', duration(r.multitasking.listeningMs));
      })(),
      past.gaps.length ? stat('Unlogged gaps', `${past.gaps.length} · ${duration(past.gapMs)}`, h('a', { href: `#evening/${yesterday}` }, 'Log them now'), 'dawn') : null,
    ),
    top.length ? bars(top.map((t) => ({ name: t.category, ms: t.ms })), (i) => colorOf(i.name)) : h('p', { class: 'empty' }, 'Nothing was recorded yesterday.'),
    r.entries.length
      ? h('p', { class: 'hint', style: { marginTop: '12px' } }, 'You logged: ', r.entries.map((e) => `${e.label} (${duration(e.end - e.start)})`).join(', '), ' · ', h('a', { href: `#evening/${yesterday}` }, 'Edit'))
      : null,
  );

  // Unfinished tasks from yesterday, each with its own Bring over, plus one for all of them.
  const schedule = async (task, choice, dialog, error) => {
    try {
      await api('/tasks/' + task.id + '/schedule', { method: 'POST', body: { from: task.day, ...choice } });
      dialog?.close();
      say(choice.later ? 'Saved for later' : choice.to === key ? 'Added to today' : 'Scheduled for ' + shortDay(choice.to));
      await refresh();
    } catch (e) { if (error && !(e instanceof SignedOut)) error.textContent = e.message; else handle(e); }
  };
  const pickDay = (task, smaller = false) => {
    const when = h('input', { type: 'date', min: key, value: smaller ? key : shiftDay(key, 1) });
    const title = h('input', { type: 'text', maxlength: 300, dir: 'auto', value: task.text });
    const error = h('p', { class: 'capture-error', role: 'alert' });
    const dialog = h('dialog', { class: 'task-dialog templates', 'aria-label': 'Schedule task' },
      h('div', { class: 'stack' },
        h('h2', {}, smaller ? 'Choose a smaller step' : 'Schedule task'),
        h('label', { class: 'field' }, h('span', {}, 'Next step'), title),
        h('p', { class: 'hint' }, 'The original task and its note stay in your history.'),
        h('label', { class: 'field' }, h('span', {}, 'Day'), when), error,
        h('div', { class: 'capture-actions' },
          h('button', { class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
          h('button', { class: 'btn primary', onclick: oneAtATime(() => schedule(task, { to: when.value, title: title.value.trim() }, dialog, error)) }, 'Schedule'))));
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
    if (smaller) title.select();
  };
  const bringAll = async () => {
    try {
      const added = await api('/tasks/carry', { method: 'POST', body: { from: yesterday, to: key } });
      say(`Brought over ${added.length} task${added.length === 1 ? '' : 's'}`);
      await refresh();
    } catch (error) {
      handle(error);
    }
  };
  const carryRows = (items) => h('ul', { class: 'list carry-list' }, items.map((t) =>
    h('li', {}, taskLabel(t),
      h('div', { class: 'row' },
        h('button', { class: 'btn soft sm', onclick: oneAtATime(() => schedule(t, { to: key })) }, 'Today'),
        h('button', { class: 'btn sm', onclick: () => pickDay(t) }, 'Schedule'),
        !t.later ? h('button', { class: 'btn ghost sm', onclick: oneAtATime(() => schedule(t, { later: true })) }, 'Leave for later') : null,
        t.moves >= 2 ? h('button', { class: 'btn ghost sm', onclick: () => pickDay(t, true) }, 'Break it down') : null))));
  const carry = unfinished.length
    ? card(
        'Left from yesterday',
        'Bring over what still matters',
        carryRows(unfinished),
        unfinished.length > 1 ? h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'btn sm', onclick: bringAll }, 'Bring all over')) : null,
      )
    : null;

  // What last night's evening log would have asked and nobody answered: the PC was off
  // at 22:00, or you only came back too late. Asked here instead, about yesterday.
  const noEvening = !past.checkins.some((c) => c.part === 'evening');
  const openGoals = past.goals.filter((g) => g.result === null);
  const openProjects = (pastProjects ?? []).filter((p) => p.status === 'active' && !answeredToday(p));
  const yesterdayOpen = noEvening || openGoals.length || openProjects.length;
  const focus = currentFocus(day, priority);
  const first = focus.active ?? focus.next;
  const fixed = focus.nextFixed;
  const priorityLine = h('p', { class: 'morning-priority', 'data-priority': true, 'aria-live': 'polite' });
  priorityLine.refreshPriority = () => {
    const { task, pinned } = currentFocus(day, priority);
    priorityLine.hidden = !task;
    if (task) priorityLine.replaceChildren(pinned ? 'Main priority · ' : 'Next task · ',
      h('strong', { dir: 'auto' }, task.text), task.resumeNote ? ' · ' + task.resumeNote : '');
  };
  priorityLine.refreshPriority();
  // These cards sit at the top of the left column with the rest, so a column never
  // stands empty next to a long card.
  const finishYesterday = yesterdayOpen
    ? [
        noEvening ? checkinCard(yesterday, 'evening', past.checkins, refresh, { title: 'How was yesterday?', withNote: true, notePrompt: 'What affected it, good or bad? (optional)' }) : null,
        openGoals.length ? goalsCard(yesterday, past.goals, refresh, { title: "How did yesterday's goals go?", review: true, allowAdd: false }) : null,
        openProjects.length ? eveningProjectsCard(yesterday, openProjects) : null,
      ]
    : [];

  setTopnav(null);
  return [
    h(
      'section',
      { class: 'card hero dawn', style: { marginBottom: '16px' } },
      h('h1', {}, greeting),
      returning ? h('p', {}, 'Your last check-in was on ', h('a', { href: '#today/' + day.lastCheckin }, longDate(day.lastCheckin)),
        '. You can start today without filling in the days you missed.') : null,
      h('p', {}, longDate(key), first ? ` · ${focus.active ? 'Now' : 'Next'} at ${clock(first.start)} · ${first.label}${first.fixed ? ' · Fixed' : ''}` : ' · No upcoming blocks'),
      fixed && fixed !== first ? h('p', {}, 'Next fixed commitment · ', clock(fixed.start), ' · ', h('bdi', {}, fixed.label)) : null,
      priorityLine,
      h('div', { class: 'row daily-shortcuts' },
        h('a', { class: 'btn primary', href: '#today' }, returning ? 'Start fresh today' : day.plan.length ? "Use today's plan" : 'Start my day'),
        hasTemplates ? h('button', { class: 'btn', onclick: () => templateDialog(key, day.plan, refresh) }, 'Day templates') : null),
    ),
    new Date(parseDay(key)).getDay() === 1
      ? h('div', { class: 'callout', style: { marginBottom: '16px' } }, 'A new week. ', h('a', { href: `#week/${shiftDay(key, -7)}` }, 'Look back on last week'), ' before you plan this one.')
      : null,
    h(
      'div',
      { class: 'grid cols-2 morning-layout' },
      h('div', { class: 'stack' },
        tasksCard(key, day.tasks, refresh, { title: "Today's tasks", note: 'Pin your priority', extra: pinTask, groupDone: true }),
        reviewSection(key, 'morning-projects', 'projects', 'Projects and targets', 'Choose a target for today',
          projectsGlanceCard(key, projects, { title: 'Your projects', morning: true })),
        carry ? reviewSection(key, 'carry', 'today', 'Left from yesterday', unfinished.length + ' unfinished', carry) : null,
        later.length ? fold('Saved for later · ' + later.length, carryRows(later)) : null,
        fold(yesterdayOpen ? 'Yesterday · finish your review' : 'Yesterday in detail', ...finishYesterday, yesterdayCard)),
      h(
        'div',
        { class: 'stack' },
        checkinCard(key, 'morning', day.checkins, refresh, {
          withNote: true,
          notePrompt: "How's your mood this morning, and what's on your mind?",
        }),
        fold('Sleep', sleepCard(day, refresh)),
        fold(day.plan.length ? `Edit your plan · ${day.plan.length} blocks` : 'Plan your day', planEditor(key, day.plan, refresh, day.entryCategories, {
          title: 'Plan your day',
          note: day.plan.length ? 'Your plan for today. Change anything that’s moved since you made it.' : 'What you’ll do today, and when',
          copyFrom: { day: yesterday, count: past.plan.length, label: "yesterday's plan" },
          outcomes: day.planComparison.blocks,
        })),
        goalsCard(key, day.goals, refresh, { title: 'Your goals for today', tasks: day.tasks }),
      ),
    ),
    h(
      'div',
      { class: 'footer-actions' },
      h('a', { class: 'btn', href: '#today' }, 'See today so far'),
      h('button', { class: 'btn primary big', onclick: () => closeOr('#today') }, 'Start my day'),
    ),
  ];
}

/** #back/<start>-<end>: the small window that opens when you come back to the PC. */
async function backPage(arg) {
  const match = /^(\d+)-(\d+)$/.exec(arg ?? '');
  if (!match) {
    location.hash = '#today';
    return [];
  }
  const away = { start: Number(match[1]), end: Number(match[2]) };
  const keys = [...new Set([dayKey(away.start), dayKey(away.end)])];
  const days = await Promise.all(keys.map((k) => api(`/day?date=${k}`)));
  const refresh = () => render();
  // The gaps inside the time away, a minute's slack either side.
  const open = days.flatMap((day) => day.gaps.filter((g) => g.end > away.start - 60000 && g.start < away.end + 60000).map((gap) => ({ day, gap })));
  const head = h(
    'div',
    { class: 'back-head' },
    h('h1', {}, 'Welcome back'),
    open.length ? h('p', {}, 'What were you doing during the gaps below?') : null,
  );
  const undo = keys.includes(lastGap?.date) && lastGap.start < away.end + 60000 && lastGap.end > away.start - 60000
    ? gapUndo({ date: lastGap.date }, refresh) : null;
  if (open.length === 0 && !undo) {
    setTimeout(() => closeOr('#today'), 1500);
    return [head, card('No gaps left', null, h('p', { class: 'hint' }, "That's all accounted for. Closing…"))];
  }
  const categories = days[0].entryCategories;
  const resume = currentFocus(days.at(-1), priority).task;
  return [
    head,
    undo,
    !open.length ? h('p', { class: 'hint' }, 'All time accounted for.') : null,
    resume?.resumeNote ? card('Resume here', null, h('strong', { dir: 'auto' }, resume.text),
      h('p', { class: 'resume-line', dir: 'auto' }, resume.resumeNote)) : null,
    h('datalist', { id: 'life-labels' }, QUICK.map(([text]) => h('option', { value: text }))),
    open.map(({ day, gap }) => gapCard(day, gap, refresh, categories)),
    open.length ? breakPauseControl(days.at(-1), true) : null,
    h(
      'div',
      { class: 'footer-actions' },
      h('a', { class: 'btn ghost', href: '#today' }, 'Open the day'),
      h('button', { class: 'btn', onclick: () => closeOr('#today') }, open.length ? 'Not now' : 'Done'),
    ),
  ];
}

const WEEKDAY_SHORT = (key) => new Date(parseDay(key)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });
const mondayOf = (key) => shiftDay(key, -((new Date(parseDay(key)).getDay() + 6) % 7));
const hhmm = (minutes) => {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
};

/** "+12m" against last week, coloured by whether more is better. */
function delta(now, before, { format = (v) => duration(Math.abs(v)), moreIsBetter = true, min = 60000 } = {}) {
  if (!now || !before) return null;
  const diff = now.value - before.value;
  if (Math.abs(diff) < min) return h('span', { class: 'delta', title: 'About the same as last week' }, '≈');
  const good = diff > 0 === moreIsBetter;
  return h('span', { class: `delta ${good ? 'up' : 'down'}`, title: 'Compared with last week' }, `${diff > 0 ? '▲' : '▼'} ${format(diff)}`);
}

const trialMeasures = { focusMs: 'PC focus', mood: 'Mood', energy: 'Energy', sleepMs: 'Sleep', phoneMs: 'Logged phone time' };

function trialDay(trial, date, refresh, label = shortDay(date)) {
  const answer = trial.dates[date];
  const record = oneAtATime(async (value) => {
    try {
      await api('/experiments/' + trial.id, { method: 'PATCH', body: { date, answer: answer === value ? null : value } });
      await refresh();
    } catch (e) { handle(e); }
  });
  return h('div', { class: 'row trial-day' }, h('span', { class: 'grow', dir: 'auto' }, label),
    date > today() ? h('span', { class: 'hint' }, 'Scheduled') :
      h('div', { class: 'seg', role: 'group', 'aria-label': label }, ['tried', 'skipped'].map((value) =>
        h('button', { class: answer === value ? 'on' : '', 'aria-pressed': String(answer === value), onclick: () => record(value) }, cap(value)))));
}

function trialDialog(week, suggestion, refresh) {
  const title = h('input', { type: 'text', maxlength: 200, dir: 'auto', value: suggestion.slice(0, 200), placeholder: 'Read before checking messages' });
  const metric = h('select', {}, Object.entries(trialMeasures).map(([v, label]) => h('option', { value: v }, label)));
  const error = h('p', { class: 'capture-error', role: 'alert' });
  const options = Array.from({ length: 7 }, (_, i) => shiftDay(week, i)).filter((d) => d >= today())
    .map((date, i) => ({ date, box: h('input', { type: 'checkbox', checked: i < 3 }) }));
  const save = oneAtATime(async () => {
    const dates = options.filter((o) => o.box.checked).map((o) => o.date);
    if (!title.value.trim() || !dates.length) { error.textContent = 'Name the change and choose at least one day.'; return; }
    try {
      await api('/experiments', { method: 'POST', body: { week, title: title.value, metric: metric.value, dates } });
      dialog.close();
      await refresh();
      say('Experiment scheduled');
    } catch (e) { error.textContent = e.message; }
  });
  const dialog = h('dialog', { class: 'task-dialog templates', 'aria-label': 'Schedule an experiment' },
    h('div', { class: 'stack' }, h('h2', {}, 'Try one change'),
      h('label', { class: 'field' }, h('span', {}, 'What will you try?'), title),
      h('label', { class: 'field' }, h('span', {}, 'Compare with the week before'), metric),
      h('p', { class: 'hint' }, 'Mark each day Tried or Skipped on Today or Week. Only finished days marked Tried count in the comparison.'),
      h('div', { class: 'trial-dates' }, options.map(({ date, box }) => h('label', { class: 'template-block' }, box, shortDay(date)))),
      error, h('div', { class: 'capture-actions' }, h('button', { class: 'btn', onclick: () => dialog.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: save }, 'Schedule experiment'))));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

function trialCard(week, suggestion, idea) {
  const node = h('div', { class: 'grid' });
  const refresh = async () => {
    const updated = await api('/week?date=' + week.start);
    node.replaceWith(trialCard(updated, suggestion, idea));
  };
  const trial = week.experiment;
  const results = week.results;
  const active = week.start === mondayOf(today());
  const next = shiftDay(week.start, 7);
  const targets = [week.start, next].filter((d) => [mondayOf(today()), shiftDay(mondayOf(today()), 7)].includes(d));
  if (!trial && !targets.length) return null;
  const remove = (t) => h('button', { class: 'btn ghost sm', onclick: oneAtATime(async () => {
    if (!confirm('Remove this experiment and its Tried or Skipped answers? Your recorded activity stays intact.')) return;
    try { await api('/experiments/' + t.id, { method: 'DELETE' }); await refresh(); } catch (e) { handle(e); }
  }) }, 'Remove experiment');
  const measure = (v) => v === null ? 'missing' : trial.metric.endsWith('Ms') ? duration(v) : v.toFixed(1) + '/5';
  const schedule = (monday) => h('button', { class: 'btn soft sm', onclick: () => trialDialog(monday, suggestion(), refresh) },
    monday === mondayOf(today()) ? 'Try this week' : 'Plan next week');
  const n = results?.current?.days ?? 0;
  node.append(card('Weekly experiment', trial ? trialMeasures[trial.metric] : 'Test one change on selected days',
    trial ? [
      h('h3', { dir: 'auto' }, trial.title),
      h('div', { class: 'trial-dates' }, Object.keys(trial.dates).map((d) => trialDay(trial, d, refresh))),
      h('div', { class: 'change-preview' },
        n ? h('strong', {}, measure(results.current.value) + ' vs ' + measure(results.previous.value) + ' the week before') : 'Waiting for a matching pair of completed days.',
        h('p', { class: 'hint' }, `${n} matched · ${results.missing} missing a reading · ${results.unanswered} unanswered · ${Object.values(trial.dates).filter((a) => a === 'skipped').length} skipped`),
        results.pairs.map((pair) => h('p', { class: 'hint' }, shortDay(pair.day) + ' · ' + measure(pair.current) + ' vs ' + shortDay(pair.baseline) + ' · ' + measure(pair.previous))),
        h('p', { class: 'hint' }, 'Only completed days marked Tried with readings on both dates count. Other factors can affect the result.')),
      remove(trial),
    ] : h('p', {}, idea ? 'Try this for a few days. ' + idea + '.' : 'Choose one small change to try. Compare focus, sleep, mood, energy or phone time on the same weekdays.'),
    active && week.upcoming ? h('div', { class: 'row trial-day' },
      h('span', { class: 'grow' }, 'Next week · ', h('bdi', {}, week.upcoming.title), ' · ', Object.keys(week.upcoming.dates).map(shortDay).join(', ')), remove(week.upcoming)) : null,
    h('div', { class: 'row', style: { marginTop: '8px' } },
      targets.map((d) => (d === week.start ? trial : week.upcoming) ? null : schedule(d)))));
  return node;
}

async function weekPage(date) {
  const start = mondayOf(date ?? today());
  const week = await api(`/week?date=${start}`);
  const { totals: t, previous: p } = week;
  const thisWeek = start === mondayOf(today());
  const avg = (a) => (a ? duration(a.value) : '—');
  const rating = (a) => (a ? a.value.toFixed(1) : '—');

  const head = h(
    'div',
    { class: 'page-head' },
    h(
      'div',
      {},
      h('h1', {}, thisWeek ? 'This week' : 'Weekly review'),
      h('p', {}, `${new Date(parseDay(week.start)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} – ${new Date(parseDay(week.end)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`),
    ),
    h(
      'div',
      { class: 'date-nav' },
      h('a', { class: 'btn', href: `#week/${shiftDay(start, -7)}`, 'aria-label': 'Previous week' }, '‹'),
      thisWeek ? null : h('a', { class: 'btn', href: '#week' }, 'This week'),
      start < mondayOf(today()) ? h('a', { class: 'btn', href: `#week/${shiftDay(start, 7)}`, 'aria-label': 'Next week' }, '›') : null,
    ),
  );

  const stats = h('div', { class: 'stats week-stats' });
  const moreStats = h('div', { class: 'stats week-stats' });
  const caption = h('span', { class: 'hint', 'aria-live': 'polite' });
  const same = h('button', { onclick: () => compare(true) }, 'Same weekdays');
  const full = h('button', { onclick: () => compare(false) }, 'Full weeks');
  const comparison = h('div', { class: 'row week-compare' },
    week.matched ? h('div', { class: 'seg', role: 'group', 'aria-label': 'Compare with last week' }, same, full) : null,
    caption);
  function compare(matched) {
    for (const b of [same, full]) {
      const selected = b === (matched ? same : full);
      b.classList.toggle('on', selected);
      b.setAttribute('aria-pressed', String(selected));
    }
    const n = week.matched?.completedDays;
    const range = n === 1 ? 'Monday' : 'Mon–' + ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][n - 1];
    caption.textContent = matched
      ? n ? range + ' · Averages use completed days with data in both weeks.' : 'No completed days yet. Showing this week so far.'
      : (thisWeek ? 'This week so far' : 'This week') + ' compared with the full previous week.';
    const metric = (label, key, format, options) => {
      const a = matched ? week.matched[key].current : t[key];
      const b = matched ? week.matched[key].previous : p[key];
      if (matched && !a) return stat(label, format(t[key]), t[key] ? 'Week so far · no match' : 'No data yet');
      const unit = key === 'sleepMs' ? 'night' : 'day';
      const counts = matched ? `${a.days} ${unit}${a.days === 1 ? '' : 's'} each week`
        : `${a?.days ?? 0} vs ${b?.days ?? 0} ${unit}${b?.days === 1 ? '' : 's'}`;
      return stat(label, format(a), [
        h('div', {}, counts),
        b ? h('div', {}, 'Last week ', h('span', { class: 'prior-value' }, format(b)), delta(a, b, options)) : 'No prior data',
      ]);
    };
    const score = { format: (v) => Math.abs(v).toFixed(1), min: 0.2 };
    stats.replaceChildren(
      metric('Focused a day', 'focusMs', avg),
      metric('Sleep a night', 'sleepMs', avg, { min: 5 * 60000 }),
      metric('Mood', 'mood', (a) => a ? `${rating(a)} ${MOODS[Math.round(a.value) - 1][0]}` : '—', score),
      metric('Energy', 'energy', (a) => a ? rating(a) + ' / 5' : '—', score),
    );
    moreStats.replaceChildren(
      metric('On the phone a day', 'phoneMs', avg, { moreIsBetter: false }),
      stat('Goals met', t.goalsTotal ? `${t.goalsMet}/${t.goalsTotal}` : '—', t.goalsPartly ? `${t.goalsPartly} partly` : null),
      stat('Tasks done', t.tasksTotal ? `${t.tasksDone}/${t.tasksTotal}` : '—', t.tasksTotal ? `${Math.round((t.tasksDone / t.tasksTotal) * 100)}%` : null),
      stat('Unlogged time', t.activeMs ? duration(t.gapMs) : '—', 'On days with PC activity'),
    );
  }
  compare(!!week.matched);

  const maxFocus = Math.max(1, ...week.days.map((d) => d.focusMs));
  const compactDays = h('div', { class: 'week-days' },
    h('div', { class: 'week-line hint' }, ['Day', 'Focused', 'Unlogged'].map((title) => h('span', {}, title))),
    week.days.map((d) => {
      const detail = (label, value) => h('div', {}, h('dt', {}, label), h('dd', {}, value));
      const known = d.past && d.activeMs > 0;
      return h('details', { class: d.date === today() ? 'today' : '' },
        h('summary', { class: 'week-line' },
          h('span', {}, WEEKDAY_SHORT(d.date)),
          h('span', {}, known ? duration(d.focusMs) : '—'),
          h('span', {}, known ? duration(d.gapMs) : '—'),
          h('span', { 'aria-hidden': 'true' }, '›')),
        h('dl', {},
          detail('Sleep', d.sleep.night ? duration(d.sleep.totalMs) + (d.sleep.night.source === 'estimated' ? ' ~' : '') : '—'),
          detail('Mood', d.mood ? moodWord(d.mood) : '—'),
          detail('Energy', d.energy ? d.energy + '/5' : '—'),
          detail('Distractions', known || d.distractionMs ? duration(d.distractionMs) : '—'),
          detail('Phone', d.phoneMs ? duration(d.phoneMs) : '—'),
          detail('On the PC', known ? duration(d.activeMs) : '—'),
          detail('Goals met', d.goalsTotal ? d.goalsMet + '/' + d.goalsTotal : '—'),
          detail('Tasks done', d.tasksTotal ? d.tasksDone + '/' + d.tasksTotal : '—')),
        h('a', { class: 'btn sm', href: '#today/' + d.date }, 'Open ' + shortDay(d.date)));
    }));
  const table = card(
    'Day by day',
    'Select a day for details',
    compactDays,
    h(
      'div',
      { class: 'table-scroll' },
      h(
        'table',
        { class: 'week-table' },
        h('thead', {}, h('tr', {}, ['Day', 'Sleep', 'Mood', 'Energy', 'Focused', 'Distractions', 'Phone', 'On the PC', 'Goals', 'Tasks', 'Unlogged'].map((c) => h('th', {}, c)))),
        h(
          'tbody',
          {},
          week.days.map((d) =>
            h(
              'tr',
              { class: !d.past ? 'future' : d.date === today() ? 'today' : '' },
              h('td', {}, h('a', { href: `#today/${d.date}` }, WEEKDAY_SHORT(d.date))),
              h('td', { title: d.sleep.night ? `${span(d.sleep.night.start, d.sleep.night.end)}${d.sleep.night.source === 'estimated' ? ' (estimated)' : ''}` : '' }, d.sleep.night ? `${duration(d.sleep.totalMs)}${d.sleep.night.source === 'estimated' ? ' ~' : ''}` : '—'),
              h('td', { title: moodWord(d.mood) }, d.mood ? MOODS[Math.round(d.mood) - 1][0] : '—'),
              h('td', {}, d.energy ? `${d.energy.toFixed(d.energy % 1 ? 1 : 0)}/5` : '—'),
              h('td', {}, h('span', { class: 'minibar', style: { width: `${Math.round((d.focusMs / maxFocus) * 60)}px` } }), duration(d.focusMs)),
              h('td', {}, duration(d.distractionMs)),
              h('td', {}, d.phoneMs ? duration(d.phoneMs) : '—'),
              h('td', {}, duration(d.activeMs)),
              h('td', {}, d.goalsTotal ? `${d.goalsMet}/${d.goalsTotal}` : '—'),
              h('td', {}, d.tasksTotal ? `${d.tasksDone}/${d.tasksTotal}` : '—'),
              h('td', { title: d.activeMs ? '' : 'The PC wasn’t used this day' }, d.past && d.activeMs && d.gapMs ? duration(d.gapMs) : '—'),
            ),
          ),
        ),
      ),
    ),
    h('p', { class: 'hint', style: { marginTop: '8px' } }, '~ sleep estimated from the PC; log it on the morning page to make it exact.'),
  );

  const pattern = focusPattern(week.days);
  const { byHour } = pattern;
  const windowText = pad(pattern.start) + ':00–' + pad(pattern.start + 2) + ':00';
  const suggestion = pattern.count >= 3 && pattern.best >= 3600000
    ? 'Reserve 25 minutes for my priority during ' + windowText : '';
  const maxHour = Math.max(1, ...byHour);
  const heat = card(
    'When you focus',
    'Focused time by hour, all week',
    h('div', { class: 'heat' }, byHour.map((ms, i) => h('div', { title: `${pad(i)}:00–${pad(i + 1)}:00 · ${duration(ms)}`, style: ms ? { background: `color-mix(in srgb, var(--accent) ${Math.round(15 + (ms / maxHour) * 85)}%, var(--panel-2))` } : {} }))),
    h('div', { class: 'heat-axis' }, byHour.map((_, i) => h('span', {}, i % 3 === 0 ? pad(i) : ''))),
  );

  const sleepBox = card(
    'Sleep rhythm',
    null,
    t.bedtime
      ? h(
          'div',
          { class: 'stats', style: { marginBottom: 0 } },
          stat('Bedtime', hhmm(t.bedtime.minutes), t.sleepMs.days > 1 ? `±${duration(t.bedtime.spread * 60000)} night to night` : 'one night so far'),
          stat('Waking', hhmm(t.wake.minutes), t.sleepMs.days > 1 ? `±${duration(t.wake.spread * 60000)}` : null),
        )
      : h('p', { class: 'empty' }, 'No nights known yet this week.'),
  );

  const noticed = card(
    'What stood out',
    pattern.days ? pattern.days + (pattern.days === 1 ? ' day' : ' days') + ' with PC activity' : null,
    week.observations.length ? h('ul', { class: 'observations' }, week.observations.map((o) => h('li', {}, o))) : h('p', { class: 'empty' }, 'Not enough yet to say much. Check in each day and it fills up.'),
  );

  const wentWell = h('textarea', { 'aria-label': 'What went well', placeholder: 'What went well this week?' }, week.review?.wentWell ?? '');
  const toChange = h('textarea', { 'aria-label': 'What to change', placeholder: 'What will you do differently next week?' }, week.review?.toChange ?? '');
  const reflect = card(
    'Your review',
    week.review ? `Saved ${new Date(week.review.updatedAt).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}` : null,
    h('div', { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', {}, 'What went well'), wentWell),
      h('label', { class: 'field' }, h('span', {}, 'What to change next week'), toChange),
      h('div', { class: 'row' }, h('button', {
        class: 'btn primary',
        onclick: async () => {
          try {
            await api(`/reviews/${week.start}`, { method: 'PUT', body: { wentWell: wentWell.value, toChange: toChange.value } });
            say('Review saved');
          } catch (error) {
            handle(error);
          }
        },
      }, 'Save review')),
    ),
  );

  const learnedBox = week.learned.length
    ? card(
        'What you learned',
        `${week.learned.length} of 7 days`,
        h('div', { class: 'learned-list' }, week.learned.map((l) =>
          h('div', { class: 'learned-day' },
            h('a', { class: 'learned-date', href: `#today/${l.day}` }, longDate(l.day)),
            h('div', { class: 'note-preview' }, renderNote(l.text)),
          ))),
      )
    : null;

  const experiment = trialCard(week, () => toChange.value.trim() || suggestion, suggestion);
  return [
    head,
    h('div', { class: 'grid week-lead' + (experiment ? ' cols-2' : '') }, noticed, experiment),
    comparison,
    stats,
    reviewSection(start, 'week-extras', 'reports', 'More weekly totals', 'Phone, goals, tasks and unlogged time', moreStats),
    weekAimsCard(week),
    h('div', { class: 'grid', style: { marginTop: '16px' } }, table),
    h(
      'div',
      { class: 'grid cols-2', style: { marginTop: '16px' } },
      h('div', { class: 'stack' }, reflect, reviewSection(start, 'hours', 'today', 'Focus and sleep', 'Hourly focus and sleep rhythm', heat, sleepBox), learnedBox),
      h(
        'div',
        { class: 'stack' },
        reviewSection(start, 'usage', 'reports', 'Where the time went', 'PC activity and distractions',
          card('Where the PC time went', null, bars(week.categories.map((c) => ({ name: c.category, ms: c.ms })), (i) => colorOf(i.name))),
          card('Biggest distractions', null, bars(week.distractions, () => colorOf('video')))),
        uncategorisedCard(week),
        reviewSection(start, 'week-projects', 'projects', 'Projects this week', 'Progress across projects', weekProjectsCard(week)),
      ),
    ),
  ];
}

/**
 * Sites and apps that no category rule matched, so they sit in "other" and count as
 * neither focus nor distraction. Picking a category adds them to categories.json,
 * which also re-sorts every past day.
 */
function uncategorisedCard(week) {
  const items = week.uncategorised ?? [];
  if (!items.length) return null;
  return card(
    'Not in any category',
    'Counted as neither focus nor distraction',
    h(
      'ul',
      { class: 'list' },
      items.map((item) => {
        const pick = h(
          'select',
          { 'aria-label': `Category for ${item.name}` },
          h('option', { value: '' }, 'Put in…'),
          week.screenCategories.map((c) => h('option', { value: c }, c)),
        );
        pick.addEventListener(
          'change',
          oneAtATime(async () => {
            if (!pick.value) return;
            try {
              await api('/categories', { method: 'POST', body: { category: pick.value, kind: item.kind, value: item.name } });
              say(`${item.name} now counts as ${pick.value}, on every day`);
              await render();
            } catch (error) {
              handle(error);
            }
          }),
        );
        return h(
          'li',
          {},
          h('span', { class: 'grow', title: item.kind === 'domain' ? 'Website' : 'App' }, item.name),
          h('span', { class: 'time' }, duration(item.ms)),
          pick,
        );
      }),
    ),
  );
}

/** What each project did that week: what moved, days worked, targets met. */
function weekProjectsCard(week) {
  if (!week.projects?.length) return null;
  const idle = week.projects.filter((p) => p.status === 'active' && p.moved.length === 0);
  return h(
    'div',
    { class: 'grid', style: { marginTop: '16px' } },
    card(
      'Projects this week',
      idle.length ? `${idle.length} not touched` : `${week.projects.length} project${week.projects.length === 1 ? '' : 's'}`,
      h(
        'ul',
        { class: 'list week-projects' },
        week.projects.map((p) => {
          const color = projectColor(p);
          const bits = [`${p.daysWorked} day${p.daysWorked === 1 ? '' : 's'} worked`];
          if (p.pcMs) bits.push(`${duration(p.pcMs)} on the PC`);
          if (p.targetDays) bits.push(`targets met ${p.targetsMet} of ${p.targetDays}`);
          if (p.daysSkipped) bits.push(`${p.daysSkipped} “nothing today”`);
          return h(
            'li',
            {},
            h('i', { class: 'dot', style: { background: color } }),
            h(
              'div',
              { class: 'grow' },
              h('div', { class: 'wp-head' }, h('a', { href: `#projects/${p.id}`, dir: 'auto' }, p.name), p.status !== 'active' ? h('span', { class: 'badge' }, p.status === 'paused' ? 'Paused' : 'Finished') : null, h('span', { class: 'hint' }, bits.join(' · '))),
              p.moved.length
                ? h('div', { class: 'chips', style: { marginTop: '6px' } }, p.moved.map((m) => h('span', { class: 'chip static', dir: 'auto' }, m.checkbox ? `✓ ${m.title}` : `${m.amount > 0 ? '+' : ''}${amountText(m.amount, m.unit)} · ${m.title}`)))
                : h('p', { class: `hint${p.status === 'active' ? ' wp-idle' : ''}`, style: { marginTop: '4px' } }, p.status === 'active' ? 'Nothing moved this week.' : 'Nothing moved.'),
            ),
            progressBar(p.fraction, color, `${p.name}: ${pct(p.fraction)} done`, 'mini'),
            h('span', { class: 'num pc-count' }, pct(p.fraction)),
          );
        }),
      ),
    ),
  );
}

const DAY_NAMES = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const DAY_FULL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function describeSchedule(s, showDays = true) {
  const days =
    s.days.length === 0 || s.days.length === 7
      ? 'every day'
      : s.days.join() === '1,2,3,4,5'
        ? 'weekdays'
        : s.days.map((d) => DAY_FULL[d]).join(', ');
  const suffix = showDays ? ` · ${days}` : '';
  if (s.type === 'at') return `At ${s.times.join(', ')}${suffix}`;
  const every = s.minutes % 60 === 0 ? (s.minutes === 60 ? 'hour' : `${s.minutes / 60} hours`) : s.minutes === 1 ? 'minute' : `${s.minutes} minutes`;
  const window = s.from === '00:00' && s.until === '24:00' ? '' : `, ${s.from}–${s.until}`;
  return `Every ${every}${window}${suffix}`;
}

// The reminder module and its PNGs arrived together. A tracker still running an
// older build can keep serving this page with its original line icon until restart.
let reminderIcon;
function reminderBadge(text) {
  return h('span', { class: 'rem-badge' }, reminderIcon
    ? h('img', { src: `/ui/${reminderIcon(text)}.png`, alt: '', width: 48, height: 48 })
    : icon('reminders'));
}

function reminderEditor(existing) {
  const editing = Boolean(existing?.id);
  const s = structuredClone(existing?.schedule ?? { type: 'every', minutes: 60, from: '09:00', until: '22:00', days: [] });
  const dialog = h('dialog', { class: 'rem-editor', 'aria-labelledby': 'rem-heading', onclose: () => dialog.remove() });
  const close = () => dialog.close();
  const text = h('input', { type: 'text', required: true, maxlength: 200, autofocus: true, dir: 'auto',
    value: existing?.text ?? '', placeholder: 'Take a short walk', 'aria-label': 'Reminder text' });
  const hours = !s.minutes || s.minutes % 60 === 0;
  const amount = h('input', { type: 'number', required: true, min: 1, value: hours ? (s.minutes ?? 60) / 60 : s.minutes, 'aria-label': 'How often' });
  const unit = h('select', { 'aria-label': 'Unit' }, h('option', { value: '1' }, 'minutes'), h('option', { value: '60' }, 'hours'));
  unit.value = hours ? '60' : '1';
  const time = (label, value) => h('input', { type: 'time', required: true, value, 'aria-label': label });
  const from = time('From', s.from ?? '09:00');
  const until = time('Until', s.until === '24:00' ? '23:59' : s.until ?? '22:00');
  const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
  const interval = h('div', { class: 'rem-interval' },
    h('div', { class: 'row' }, 'Every', amount, unit),
    field('From', from), field('Until', until));
  const times = (s.times ?? ['09:00']).map((t) => time('Time', t));
  const fixed = h('div', { class: 'row' });
  const drawTimes = () => {
    fixed.replaceChildren(...times.map((input, i) => {
      input.setAttribute('aria-label', `Time ${i + 1}`);
      return h('div', { class: 'row' }, input, times.length > 1 && h('button', {
        type: 'button', class: 'icon-btn', 'aria-label': `Remove time ${i + 1}`, onclick: () => {
          times.splice(i, 1);
          drawTimes();
          times[Math.min(i, times.length - 1)].focus();
        },
      }, icon('close')));
    }), h('button', { class: 'btn soft', type: 'button', onclick: () => {
      times.push(time('Time', '12:00'));
      drawTimes();
      times.at(-1).focus();
    } }, icon('plus'), 'Add time'));
    updatePreview();
  };

  const message = h('p', { class: 'rem-error', role: 'alert' });
  const preview = h('div', { class: 'rem-sample' });
  const updatePreview = () => {
    unit.options[0].textContent = amount.valueAsNumber === 1 ? 'minute' : 'minutes';
    unit.options[1].textContent = amount.valueAsNumber === 1 ? 'hour' : 'hours';
    const title = text.value.trim();
    const first = s.type === 'every' ? from.value : times.map((t) => t.value).filter(Boolean).sort()[0];
    preview.replaceChildren(reminderBadge(title), h('div', {},
      h('b', { dir: 'auto' }, title || 'Your reminder'),
      h('span', {}, first ? `Scheduled for ${first}` : 'Choose a time')));
  };
  const kind = h('div', { class: 'seg', role: 'group', 'aria-label': 'Kind of schedule' });
  const detail = h('div');
  const setType = (type) => {
    s.type = type;
    for (const button of kind.children) {
      button.classList.toggle('on', button.value === type);
      button.setAttribute('aria-pressed', String(button.value === type));
    }
    detail.replaceChildren(type === 'every' ? interval : fixed);
    message.textContent = '';
    updatePreview();
  };
  for (const [type, label] of [['every', 'Repeat interval'], ['at', 'Set times']]) {
    kind.append(h('button', { type: 'button', value: type, onclick: () => setType(type) }, label));
  }
  drawTimes();
  setType(s.type);

  const selected = new Set(s.days.length ? s.days : DAY_FULL.keys());
  const days = h('div', { class: 'days', role: 'group', 'aria-label': 'Days' });
  const resetDays = h('button', { type: 'button', class: 'btn ghost sm', onclick: () => {
    DAY_FULL.forEach((_, d) => selected.add(d));
    refreshDays();
  } }, 'Every day');
  function refreshDays() {
    [...days.children].forEach((button, d) => {
      button.classList.toggle('on', selected.has(d));
      button.setAttribute('aria-pressed', String(selected.has(d)));
    });
    resetDays.disabled = selected.size === 7;
    message.textContent = '';
  }
  DAY_FULL.forEach((name, d) => days.append(h('button', { type: 'button', onclick: () => {
    if (selected.has(d)) selected.delete(d);
    else selected.add(d);
    refreshDays();
  } }, name)));
  refreshDays();

  const submit = h('button', { class: 'btn primary', type: 'submit' }, editing ? 'Save changes' : 'Add reminder');
  const save = oneAtATime(async () => {
    if (!text.value.trim()) {
      message.textContent = 'Enter a reminder first.';
      text.focus();
      return;
    }
    if (!selected.size) {
      message.textContent = 'Choose at least one day.';
      return;
    }
    const days = selected.size === 7 ? [] : [...selected].sort();
    const schedule = s.type === 'every'
      ? { type: 'every', minutes: Number(amount.value) * Number(unit.value), from: from.value, until: until.value === '23:59' ? '24:00' : until.value, days }
      : { type: 'at', times: times.map((t) => t.value), days };
    submit.disabled = true;
    try {
      await api(editing ? `/reminders/${existing.id}` : '/reminders', {
        method: editing ? 'PATCH' : 'POST', body: { text: text.value.trim(), schedule },
      });
      close();
      say(editing ? 'Reminder saved' : 'Reminder added');
      await render();
    } catch (error) {
      if (error instanceof SignedOut) { close(); handle(error); }
      else message.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
  dialog.append(
    h('header', {}, h('h2', { id: 'rem-heading' }, editing ? 'Edit reminder' : 'New reminder'),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close', onclick: close }, icon('close'))),
    h('form', { onsubmit: (event) => { event.preventDefault(); save(); }, oninput: () => { message.textContent = ''; updatePreview(); } },
      h('div', { class: 'form-grid' },
        field('Remind me to', text),
        h('div', { class: 'field' }, h('span', {}, 'Schedule'), kind, detail),
        h('div', { class: 'field' }, h('div', { class: 'rem-day-label' }, 'Repeat on', resetDays), days), message),
      h('aside', { class: 'rem-preview' }, h('h3', {}, 'Notification preview'),
        h('div', { class: 'rem-popup' },
          h('div', { class: 'rem-brand' }, document.querySelector('.brand .mark').cloneNode(true), h('span', { lang: 'ar' }, 'رقيب')),
          preview,
          h('div', { class: 'rem-delay' }, '10 minutes', icon('down')),
          h('div', { class: 'rem-sample-actions' }, h('span', {}, 'Snooze'), h('span', {}, 'Done'))),
        h('p', {}, 'Windows controls the final appearance.')),
      h('footer', {}, h('button', { class: 'btn ghost', type: 'button', onclick: close }, 'Cancel'), submit)));
  main.append(dialog);
  dialog.showModal();
}

const PRESETS = [
  { text: 'Take your medicine', schedule: { type: 'at', times: ['09:00', '21:00'], days: [] } },
  { text: 'Drink some water', schedule: { type: 'every', minutes: 60, from: '09:00', until: '23:00', days: [] } },
  { text: 'Stand up and stretch', schedule: { type: 'every', minutes: 45, from: '09:00', until: '22:00', days: [] } },
  { text: 'Rest your eyes: look 6 m away for 20 s', schedule: { type: 'every', minutes: 20, from: '09:00', until: '23:00', days: [] } },
];

function reminderHistory(fires = []) {
  if (!fires.length) return null;
  const done = fires.filter((f) => f.doneAt !== null).length;
  return h('details', { class: 'rem-history' },
    h('summary', {}, icon('down'), `${done} of ${fires.length} done today`),
    h('div', {}, fires.map((fire) => h('span', {}, clock(fire.slot), ' · ',
      fire.doneAt === null ? 'No response' : `Done at ${clock(fire.doneAt)}`))));
}

function reminderCard(r, first) {
  const next = !r.enabled ? 'Paused' : !r.next ? 'No upcoming time'
    : `${dayKey(r.next) === today() ? '' : DAY_FULL[new Date(r.next).getDay()] + ' '}${clock(r.next)}`;
  const toggle = h('input', { type: 'checkbox', checked: r.enabled, 'aria-label': `Enable ${r.text}`, onchange: async () => {
    toggle.disabled = true;
    try {
      await api(`/reminders/${r.id}`, { method: 'PATCH', body: { enabled: toggle.checked } });
      await render();
    } catch (error) {
      toggle.checked = r.enabled;
      toggle.disabled = false;
      handle(error);
    }
  } });
  const test = oneAtATime(async () => {
    try {
      await api(`/reminders/${r.id}/test`, { method: 'POST' });
      say('Test sent to Windows. Done won’t be recorded.');
    } catch (error) { handle(error); }
  });
  const remove = async () => {
    if (!confirm(`Delete the reminder "${r.text}"?`)) return;
    try {
      await api(`/reminders/${r.id}`, { method: 'DELETE' });
      await render();
    } catch (error) { handle(error); }
  };
  return h('section', { class: `card reminder${first ? ' upcoming' : ''}${r.enabled ? '' : ' off'}`, 'aria-label': r.text },
    h('div', { class: 'rem-body' }, reminderBadge(r.text),
      h('div', {},
        h('div', { class: 'rem-next' }, r.enabled && r.next && icon('today'), first ? 'Up next · ' : r.next ? 'Next · ' : '', next),
        h('h2', { dir: 'auto' }, r.text),
        h('div', { class: 'rem-schedule' }, describeSchedule(r.schedule))),
      h('label', { class: 'switch', title: r.enabled ? 'Pause reminder' : 'Enable reminder' }, toggle, h('span', { class: 'knob' }))),
    h('div', { class: 'rem-tools' },
      reminderHistory(r.today),
      h('div', { class: 'rem-actions' },
        h('button', { class: 'btn ghost sm', onclick: test, title: 'Send a test notification to this PC' }, icon('reminders'), 'Test'),
        h('button', { class: 'btn ghost sm', onclick: () => reminderEditor(r) }, icon('pencil'), 'Edit'),
        h('button', { class: 'btn ghost sm icon danger', onclick: remove, title: 'Delete reminder', 'aria-label': `Delete ${r.text}` }, icon('trash')))));
}

async function remindersPage() {
  const reminders = await api('/reminders');
  const snapshot = JSON.stringify(reminders);
  if (!reminderIcon) {
    try { ({ reminderIcon } = await import('./reminder.js')); } catch { /* See reminderBadge. */ }
  }
  reminders.sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity) || Number(b.enabled) - Number(a.enabled));
  const active = reminders.filter((r) => r.enabled).length;
  const paused = reminders.length - active;
  const list = h('div', { class: 'rem-list' }, reminders.length
    ? reminders.map((r, i) => reminderCard(r, i === 0 && !!r.next))
    : h('section', { class: 'card rem-empty' }, reminderBadge(''),
      h('h2', {}, 'No reminders yet'), h('p', {}, 'Choose a quick start or create your own schedule.'),
      h('button', { class: 'btn soft', onclick: () => reminderEditor() }, icon('plus'), 'Create a reminder')));
  const presets = h('aside', { class: 'card rem-presets' },
    h('h2', {}, 'Quick start'),
    PRESETS.map((p) => h('button', { onclick: () => reminderEditor(p) },
      reminderBadge(p.text),
      h('span', {}, h('b', {}, p.text), h('small', {}, describeSchedule(p.schedule, false))),
      icon('plus'))));
  const page = h('div', { class: 'rem-page' },
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, 'Reminders'), h('p', {}, reminders.length
        ? `${active} active${paused ? ` · ${paused} paused` : ''}`
        : 'Get a Windows notification when it’s time.')),
      h('button', { class: 'btn primary', onclick: () => reminderEditor() }, icon('plus'), 'New reminder')),
    h('div', { class: 'rem-layout' }, list, presets));
  // Update after a desktop Done press or a new slot without interrupting edits.
  const date = today();
  const busy = () => !page.isConnected || document.hidden || page.querySelector('details[open], :focus-visible, dialog[open]');
  page.refresh = async () => {
    if (busy()) return;
    const fresh = await api('/reminders');
    if (!busy() && (today() !== date || JSON.stringify(fresh) !== snapshot)) await render();
  };
  return page;
}

const serviceNames = { gym: 'Gym sync', fitbit: 'Fitbit', orders: 'Phone orders' };
const whenSynced = (ms) => (dayKey(ms) === today() ? 'Today' : shortDay(dayKey(ms))) + ' at ' + clock(ms);
function recordingLabel(p) {
  if (p.until) return 'Paused until ' + (dayKey(p.until) === today() ? clock(p.until) : whenSynced(p.until));
  return ({ recording: 'Recording', locked: 'PC locked', error: 'Recording error', demo: 'Demo' })[p.recording] ?? 'Status unavailable';
}

let privacyVersion = 0;
function showPrivacy(p) {
  const pill = document.querySelector('.topbar .status');
  pill.dataset.mode = p.recording;
  document.getElementById('recording').textContent = recordingLabel(p);
  const connected = p.services.filter((s) => s.enabled).map((s) => serviceNames[s.name]);
  if (p.phone === 'On') connected.push('Phone access');
  const issues = p.services.some((s) => s.problem || (s.enabled && s.history && s.history.result !== 'ok'));
  document.querySelector('[data-foot] span').textContent = p.recording === 'demo' ? 'Demo · No recording or sync'
    : p.recording === 'unknown' ? 'Status unavailable' : issues ? 'Check sync status' : connected.join(' · ') || 'No active connections';
  const panel = document.getElementById('privacy-panel');
  if (panel && !panel.contains(document.activeElement)) panel.replaceWith(privacyPanel(p));
}

async function checkPrivacy() {
  const version = ++privacyVersion;
  try {
    const p = await api('/privacy');
    if (version === privacyVersion) showPrivacy(p);
    return p;
  } catch (error) {
    if (error instanceof SignedOut) throw error;
    const fallback = { recording: demoTabs ? 'demo' : 'unknown', services: [] };
    if (version === privacyVersion) showPrivacy(fallback);
    return fallback;
  }
}

function privacyPanel(p) {
  const change = async (body) => {
    if (body.service === 'orders' && body.enabled && !confirm('Resume unattended Claude Code orders from the phone, including queued requests?')) return;
    const panel = document.getElementById('privacy-panel');
    const buttons = panel.querySelectorAll('button');
    for (const b of buttons) b.disabled = true;
    try {
      const next = await api('/privacy', { method: 'PUT', body });
      privacyVersion++;
      panel.replaceWith(privacyPanel(next));
      showPrivacy(next);
      say('Privacy controls updated');
    } catch (error) {
      for (const b of buttons) b.disabled = false;
      handle(error);
    }
  };
  const demo = p.recording === 'demo';
  const descriptions = {
    gym: 'Syncs workouts, plans, weigh-ins and notes at 11:55 PM local time or after wake. Imports rides and phone app sessions every 30 minutes.',
    fitbit: 'Reads band activity, sleep and heart data from Google Health.',
    orders: 'Claude Code processes requests unattended on this PC and sends replies back through the gym service.',
  };
  const controls = p.editable ? h('div', { class: 'row' },
    p.until ? h('button', { class: 'btn primary sm', onclick: () => change({ service: 'recording', minutes: 0 }) }, 'Resume recording')
      : [15, 60, 120].map((minutes) => h('button', { class: 'btn sm', onclick: () => change({ service: 'recording', minutes }) },
        'Pause ' + (minutes === 15 ? '15 min' : minutes / 60 + 'h')))) : null;
  const rows = demo ? Object.keys(descriptions).map((name) => ({ name })) : p.services;
  const result = card('Recording & connections', recordingLabel(p),
    h('p', { class: 'hint' }, demo ? 'Fictional profile. Recording, phone access and external connections are off.'
      : p.recording === 'unknown' ? 'Could not check the tracker. Reconnect to see the latest status.'
      : 'Pausing stops PC activity recording. Enabled sync, reminders, orders, backups and phone access continue.'),
    controls,
    h('ul', { class: 'list connection-list' },
      h('li', {}, h('div', { class: 'grow' }, h('strong', {}, 'Phone access'), h('p', { class: 'hint' }, 'Paired phones can open your tracker over local Wi-Fi.')),
        h('span', { class: 'badge' }, p.phone ?? (demo ? 'Off' : 'Unknown'))),
      rows.map((s) => {
        const history = s.history;
        const problem = s.problem || (s.enabled && history && history.result !== 'ok');
        const state = demo ? 'Off' : s.problem ? 'Check setup' : !s.configured ? (s.name === 'orders' ? 'Off' : 'Not connected')
          : !s.enabled ? 'Off' : s.busy ? 'Running' : problem ? (history.result === 'partial' ? 'Incomplete' : 'Failed') : 'On';
        return h('li', {},
          h('div', { class: 'grow' },
            h('strong', {}, serviceNames[s.name]), s.destination ? h('span', { class: 'hint' }, ' · ' + s.destination) : null,
            h('p', { class: 'hint' }, descriptions[s.name]),
            s.configured ? h('small', {}, history?.success ? 'Last successful check · ' + whenSynced(history.success) : 'No successful check recorded',
              problem && history ? ' · Last attempt ' + whenSynced(history.at) : '', !s.enabled && s.busy ? ' · Finishing current request' : '') : null,
            !demo && s.name === 'orders' && !s.configured ? h('small', {}, 'Requires explicit opt-in in gym-sync.json on the PC.') : null),
          h('span', { class: 'badge' + (problem ? ' danger' : '') }, state),
          p.editable && s.configured ? h('button', { class: 'btn sm', 'aria-label': (s.enabled ? 'Turn off ' : 'Turn on ') + serviceNames[s.name],
            onclick: () => change({ service: s.name, enabled: !s.enabled }) }, s.enabled ? 'Turn off' : 'Turn on') : null);
      })),
    !demo && p.editable ? h('p', { class: 'hint' }, 'These switches control background jobs. Current requests can finish. Manual command-line sync is separate.') : null);
  result.id = 'privacy-panel';
  return result;
}

async function settingsPage() {
  const [s, phone, privacy] = await Promise.all([api('/settings'), phoneCard(), checkPrivacy()]);
  const save = async (change, message = 'Saved') => {
    try {
      await api('/settings', { method: 'PUT', body: change });
      if (change.evening) eveningSettings = { ...eveningSettings, ...change.evening };
      say(message);
    } catch (error) {
      handle(error);
      await render();
    }
  };
  const toggle = (checked, label, onchange) =>
    h('label', { class: 'inline' }, h('span', { class: 'switch' }, h('input', { type: 'checkbox', checked, onchange: (e) => onchange(e.target.checked) }), h('span', { class: 'knob' })), label);
  const time = (value, onchange, label) => h('input', { type: 'time', value, 'aria-label': label, onchange: (e) => onchange(e.target.value) });

  return [
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Settings'), h('p', {}, 'Changes apply straight away.'))),
    privacyPanel(privacy),
    h(
      'div',
      { class: 'stack' },
      phone,
      card(
        'Morning page',
        null,
        h('p', { class: 'hint', style: { marginBottom: '12px' } }, "Opens by itself the first time you're at the PC in this window each day: yesterday's summary, then today's tasks."),
        h('div', { class: 'row' },
          toggle(s.morning.enabled, 'Open the morning page', (v) => save({ morning: { enabled: v } })),
          h('span', { class: 'hint' }, 'between'), time(s.morning.from, (v) => save({ morning: { from: v } }), 'Morning from'),
          h('span', { class: 'hint' }, 'and'), time(s.morning.until, (v) => save({ morning: { until: v } }), 'Morning until'),
        ),
        h('div', { class: 'row', style: { marginTop: '12px' } }, h('a', { class: 'btn', href: '#morning' }, 'Show it now')),
      ),
      strengthStandardsCard(),
      card(
        'Evening log',
        null,
        h('p', { class: 'hint', style: { marginBottom: '12px' } }, "A notification with your day so far, asking you to fill in the gaps. If the PC is off at that time, it comes the next time you use it that evening, until the cut-off. After that, the morning page asks about yesterday instead: how it went, your goals, and your projects."),
        h('div', { class: 'row' },
          toggle(s.evening.enabled, 'Send the evening log at', (v) => save({ evening: { enabled: v } })),
          time(s.evening.at, (v) => save({ evening: { at: v } }), 'Evening time'),
        ),
        h('div', { class: 'row', style: { marginTop: '12px' } },
          h('span', {}, 'Not after'),
          time(s.evening.lateAfter ?? '23:00', (v) => save({ evening: { lateAfter: v } }), 'Evening cut-off'),
          h('span', { class: 'hint' }, 'later than this, it waits for the morning'),
        ),
        h('div', { class: 'row', style: { marginTop: '12px' } },
          h('button', { class: 'btn', onclick: async () => { try { await api('/evening/test', { method: 'POST' }); say('Sent: look for the notification'); } catch (error) { handle(error); } } }, 'Send it now'),
        ),
      ),
      card(
        'Projects',
        null,
        h('p', { class: 'hint', style: { marginBottom: '12px' } }, 'The evening log always asks what you did on each active project. Switch this on for a separate reminder on days you skip it: it only comes when a project is still unanswered, and not after the evening log has gone out.'),
        h('div', { class: 'row' },
          toggle(s.projects.reminder.enabled, 'Remind me about my projects at', (v) => save({ projects: { reminder: { enabled: v } } })),
          time(s.projects.reminder.at, (v) => save({ projects: { reminder: { at: v } } }), 'Project reminder time'),
        ),
        h('div', { class: 'row', style: { marginTop: '12px' } },
          h('span', {}, 'Flag a project after'),
          h('input', { type: 'number', min: 1, max: 60, value: s.projects.neglectAfterDays, style: { width: '80px' }, 'aria-label': 'Days without work', onchange: (e) => save({ projects: { neglectAfterDays: Number(e.target.value) } }) }),
          h('span', {}, 'days without work'),
        ),
        h('div', { class: 'row', style: { marginTop: '12px' } },
          h('button', { class: 'btn', onclick: async () => { try { const r = await api('/projects/reminder/test', { method: 'POST' }); say(r.sent ? 'Sent: look for the notification' : 'Nothing to ask: every active project is answered for today'); } catch (error) { handle(error); } } }, 'Send it now'),
          h('a', { class: 'btn ghost', href: '#projects' }, 'Your projects'),
        ),
      ),
      card(
        'Job hours',
        null,
        h('p', { class: 'hint', style: { marginBottom: '12px' } }, "Shaded on the day's timeline, so you can see your working hours against everything else."),
        h('div', { class: 'row' },
          toggle(s.job.enabled, 'Highlight my job from', (v) => save({ job: { enabled: v } })),
          time(s.job.from, (v) => save({ job: { from: v } }), 'Job starts'),
          h('span', { class: 'hint' }, 'to'), time(s.job.until, (v) => save({ job: { until: v } }), 'Job ends'),
        ),
        (() => {
          let picked = s.job.days.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : [...s.job.days];
          const box = h('div', { class: 'days', role: 'group', 'aria-label': 'Job days' });
          const draw = () =>
            box.replaceChildren(
              ...DAY_NAMES.map((name, d) =>
                h('button', {
                  type: 'button', class: picked.includes(d) ? 'on' : '', title: DAY_FULL[d], 'aria-pressed': String(picked.includes(d)),
                  onclick: () => {
                    const next = picked.includes(d) ? picked.filter((x) => x !== d) : [...picked, d].sort();
                    if (next.length === 0) return; // Never no days at all.
                    picked = next;
                    draw();
                    save({ job: { days: picked.length === 7 ? [] : picked } });
                  },
                }, name),
              ),
            );
          draw();
          return h('div', { class: 'row', style: { marginTop: '12px' } }, h('span', {}, 'On'), box);
        })(),
      ),
      card(
        'Gaps',
        null,
        h('div', { class: 'row' },
          h('span', {}, 'Ask about stretches without PC use of at least'),
          h('input', { type: 'number', min: 1, max: 240, value: s.gaps.minMinutes, style: { width: '80px' }, 'aria-label': 'Minutes', onchange: (e) => save({ gaps: { minMinutes: Number(e.target.value) } }) }),
          h('span', {}, 'minutes'),
        ),
      ),
      card(
        'When you come back',
        null,
        h('p', { class: 'hint', style: { marginBottom: '12px' } }, "When you return to the PC after a gap, رقيب asks what you were doing while it's fresh. A gap counts after the shortest gap above if the screen was locked or the PC asleep or off, or after 45 minutes if it was left on (you may have been reading). Skipped when you've already logged it, and when the morning page or evening log opens instead."),
        h(
          'div',
          { class: 'seg', role: 'group', 'aria-label': 'How to ask' },
          [['window', 'Open a small window'], ['toast', 'Show a notification'], ['off', "Don't ask"]].map(([mode, label]) =>
            h('button', { type: 'button', class: s.back.mode === mode ? 'on' : '', onclick: async () => { await save({ back: { mode } }); await render(); } }, label),
          ),
        ),
      ),
      card(
        'Multitasking',
        null,
        h('p', { class: 'hint', style: { marginBottom: '12px' } }, "Records which apps are playing sound (music, podcasts, videos, calls) alongside what's in front, so the day shows when you worked while listening. The same exclusions as for windows apply, and nothing is recorded while locked or paused. For Chrome tabs, update the extension so it can say which tab is playing."),
        toggle(s.audio.enabled, 'Record background sound', (v) => save({ audio: { enabled: v } })),
      ),
      card(
        'Other screens',
        null,
        h('p', { class: 'hint', style: { marginBottom: '12px' } }, "With more than one monitor, records the window on top of each screen you aren't typing on, so the day shows the notes or video you kept up beside your work. It doesn't count toward active time. The same exclusions as for windows apply, and nothing is recorded while locked or paused. Chrome windows are named only once the extension is updated, since private windows can't be told apart otherwise."),
        s.screens ? toggle(s.screens.enabled, 'Record what is on the other screens', (v) => save({ screens: { enabled: v } })) : null,
      ),
    ),
  ];
}

// ------------------------------------------------------------------ projects

// Colours a project can take: the category hues, readable in light and dark.
const PROJECT_COLORS = ['#0f766e', '#2f6bd8', '#6b4fc8', '#c23b78', '#c8402f', '#b8650f', '#5b7a99'];
const projectColor = (p) => p.color ?? 'var(--accent)';
const amountText = (n, unit) => (unit ? `${n} ${unit}` : String(n));
const pct = (f) => `${Math.round(f * 100)}%`;
const daysFrom = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 86_400_000);
const shortDay = (key) => new Date(parseDay(key)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const planText = (s) => (s.plan.ahead === 0 ? 'on plan' : s.plan.ahead > 0 ? `${amountText(s.plan.ahead, s.unit)} ahead of plan` : `${amountText(-s.plan.ahead, s.unit)} behind plan`);
// Which tab each project was last showing, so redraws keep it and a new one starts on its sub-tasks.
const projectTabs = new Map();

function dueText(due, key) {
  const d = daysFrom(key, due);
  if (d < 0) return `was due ${shortDay(due)}`;
  if (d === 0) return 'due today';
  if (d === 1) return 'due tomorrow';
  return `due ${shortDay(due)} · ${d} days left`;
}

function workedText(p, key) {
  if (!p.lastWorked) return 'not worked on yet';
  const d = daysFrom(p.lastWorked, key);
  return d <= 0 ? 'worked on today' : d === 1 ? 'worked on yesterday' : `last worked ${d} days ago`;
}

function progressBar(fraction, color, label, cls = '') {
  const value = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  return h(
    'div',
    { class: `pbar ${cls}`, role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': value },
    h('div', { class: 'pfill', style: { width: `${value}%`, background: color } }),
  );
}

/** Runs a change, then redraws the page; errors go to the snackbar. */
async function act(change) {
  try {
    await change();
    await render();
  } catch (error) {
    handle(error);
  }
}

const subtaskSummary = (s) => (s.total === null ? (s.done >= 1 ? 'Done' : 'Not done') : `${s.done} / ${amountText(s.total, s.unit)}`);

function colorPicker(current, onPick) {
  const box = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Colour' });
  const draw = (selected) =>
    box.replaceChildren(
      ...PROJECT_COLORS.map((c) =>
        h('button', {
          type: 'button',
          class: `swatch${c === selected ? ' on' : ''}`,
          style: { background: c },
          role: 'radio',
          'aria-checked': c === selected ? 'true' : 'false',
          'aria-label': `Colour ${c}`,
          onclick: () => {
            draw(c);
            onPick(c);
          },
        }),
      ),
    );
  draw(current);
  return box;
}

// The list ---------------------------------------------------------------------

function revealTask(row) {
  row.closest('.today-actions')?.showTasks();
  const section = row.closest('.today-section');
  if (section) section.open = true;
  const completed = row.closest('.today-finished');
  if (completed) completed.open = true;
  row.tabIndex = -1;
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'center' });
}

function targetTaskAction(p, s, date, planDay = null) {
  if (!p.taskLinks || p.status !== 'active' || date < today()) return null;
  const suggestion = targetTaskSuggestion(s, planDay?.target ?? s.todayTarget, planDay?.done ?? s.doneToday);
  const links = p.taskLinks.filter((link) => link.subtaskId === s.id && link.day === date);
  if (!links.length && (!suggestion || (suggestion.target === null && date !== today()))) return null;
  const button = h('button', { type: 'button', class: 'btn sm soft target-task' });
  const actions = h('span', { class: 'target-actions' }, button);
  const linkedTask = () => targetTaskLink(links, priority);
  const draw = () => {
    const linked = links.length > 0;
    const action = linked ? 'View task' : 'Add task';
    button.setAttribute('aria-label', action + ' for ' + s.title + ' · ' + shortDay(date));
    button.title = action + ' · ' + s.title;
    button.replaceChildren(icon(linked ? 'link' : 'plus'), action);
    actions.querySelector('.pin')?.remove();
    if (linked && !planDay) {
      const pin = priorityButton(linkedTask, 'Target · ' + s.title);
      if (pin) actions.append(pin);
    }
  };
  button.taskChanged = (task) => {
    if (task.day !== date) return;
    const index = links.findIndex((link) => link.id === task.id);
    if (task.target?.subtaskId === s.id) {
      if (index < 0) links.push(task);
      else links[index] = task;
    } else if (index >= 0) links.splice(index, 1);
    else return;
    if (!links.length && !suggestion) actions.remove();
    else draw();
  };
  draw();
  button.onclick = oneAtATime(async () => {
    if (links.length) {
      const kind = 'task-' + linkedTask().id;
      const row = main.querySelector('[data-source="' + kind + '"]');
      if (row) return revealTask(row);
      const hash = '#today/' + date;
      noteJump = { hash, kind };
      if (location.hash === hash) await render();
      else location.hash = hash;
      return;
    }
    const title = h('input', { type: 'text', value: suggestion.text, dir: 'auto', required: true, maxlength: 300 });
    const note = h('input', { type: 'text', dir: 'auto', maxlength: 240, placeholder: 'Where will you start?' });
    const pin = date === today() ? h('input', { type: 'checkbox' }) : null;
    // Save edits separately so a first-step draft doesn't freeze the suggested
    // title when more progress is recorded before the dialog reopens.
    const draftId = 'target-task:' + p.id + ':' + s.id + ':' + date;
    const titleDraft = formDraft(drafts, draftId, { title });
    const noteDraft = formDraft(drafts, draftId + ':note', { note });
    const detail = suggestion.amount
      ? suggestion.amount + (suggestion.target === null ? ' left overall' : ' left for this target')
      : 'Checkbox';
    const result = await taskTargetDialog(null, 'Create linked task', [
      h('div', { class: 'target-detail' }, h('small', { dir: 'auto' }, p.name), h('strong', { dir: 'auto' }, s.title),
        h('span', {}, shortDay(date), ' · ', detail)),
      h('label', { class: 'field' }, h('span', {}, 'Task'), title),
      h('label', { class: 'field' }, h('span', {}, 'First step (optional)'), note),
      pin ? h('label', { class: 'check' }, pin, 'Make this my priority today') : null,
      h('p', { class: 'hint' }, 'You’ll confirm project progress when you finish the task.'),
    ], h('button', { type: 'submit', class: 'btn primary' }, icon('plus'), 'Add task'), async () => {
      if (!title.value.trim()) throw new Error('Enter a task title.');
      const clearTitle = titleDraft.onSuccess();
      const clearNote = noteDraft.onSuccess();
      const saved = await api('/subtasks/' + s.id + '/task', { method: 'POST', body: {
        day: date, text: title.value.trim(), resumeNote: note.value.trim(), projectId: p.id, title: s.title,
        total: s.total, unit: s.unit, done: s.done, doneToday: suggestion.doneToday, target: suggestion.target,
      } });
      clearTitle();
      clearNote();
      return saved;
    });
    if (!result) return;
    const pinned = pin?.checked && result.task.doneAt === null && date === today();
    if (pinned) savePriority(result.task);
    taskSaved(result.task);
    if (pinned) {
      refreshPriority();
      return say(result.created ? 'Task added and pinned for today' : 'Existing linked task pinned for today');
    }
    say(result.created ? 'Linked task added for ' + shortDay(date) : 'A task is already linked for ' + shortDay(date));
  });
  return actions;
}

function projectCard(p, key) {
  const color = projectColor(p);
  const targets = p.subtasks.filter((s) => s.todayTarget !== null);
  return h(
    'section',
    { class: `card project-card${p.status === 'active' ? '' : ' muted'}` },
    h(
      'div',
      { class: 'pc-head' },
      h('i', { class: 'dot', style: { background: color } }),
      h('h2', { dir: 'auto', class: 'grow' }, h('a', { href: '#projects/' + p.id }, p.name)),
      p.status !== 'active' ? h('span', { class: 'badge' }, p.status === 'paused' ? 'Paused' : 'Finished') : null,
      h('span', { class: 'pc-pct num' }, pct(p.fraction)),
    ),
    progressBar(p.fraction, color, `${p.name}: ${pct(p.fraction)} done`),
    h(
      'p',
      { class: 'pc-meta' },
      [p.due ? dueText(p.due, key) : null, workedText(p, key), p.match?.length ? `${duration(p.pcMs ?? 0)} on the PC` : null, p.status === 'active' ? (answeredToday(p) ? 'today answered' : 'today not answered yet') : null].filter(Boolean).join(' · '),
    ),
    p.neglectedDays !== null ? h('p', { class: 'pc-warn' }, `Not touched in ${p.neglectedDays} days`) : null,
    p.subtasks.length
      ? h(
          'ul',
          { class: 'pc-subs' },
          p.subtasks.slice(0, 6).map((s) =>
            h(
              'li',
              {},
              h('span', { class: 'grow', dir: 'auto' }, s.title),
              s.total === null ? h('span', { class: `tick${s.done >= 1 ? ' on' : ''}`, 'aria-label': s.done >= 1 ? 'done' : 'not done' }, s.done >= 1 ? '✓' : '') : progressBar(s.fraction, color, s.title, 'mini'),
              h('span', { class: 'num pc-count' }, s.total === null ? '' : `${s.done}/${s.total}`),
            ),
          ),
          p.subtasks.length > 6 ? h('li', { class: 'hint' }, `and ${p.subtasks.length - 6} more`) : null,
        )
      : h('p', { class: 'hint' }, 'No sub-tasks yet.'),
    targets.length
      ? h(
          'div',
          { class: 'pc-targets' },
          targets.map((s) => {
            const met = (s.total === null ? s.done : s.doneToday) >= s.todayTarget;
            return h('div', { class: 'row' },
              h('span', { class: 'grow' }, h('bdi', {}, s.title),
                h('small', {}, 'Today · ', s.total === null ? (met ? 'Done' : 'To do') : Math.max(0, s.doneToday) + ' of ' + amountText(s.todayTarget, s.unit))),
              targetTaskAction(p, s, key));
          }),
        )
      : null,
  );
}

function newProjectForm(onCancel) {
  const name = h('input', { type: 'text', dir: 'auto', placeholder: 'Anatomy exam, side project, a book…', 'aria-label': 'Project name', maxlength: 100 });
  const due = h('input', { type: 'date', 'aria-label': 'Deadline' });
  let color = PROJECT_COLORS[0];
  const save = oneAtATime(() =>
    act(async () => {
      if (!name.value.trim()) throw new Error('Give the project a name');
      const made = await api('/projects', { method: 'POST', body: { name: name.value, due: due.value || null, color } });
      location.hash = `#projects/${made.id}`;
    }));
  name.addEventListener('keydown', (e) => e.key === 'Enter' && save());
  setTimeout(() => name.focus(), 0);
  return card(
    'New project',
    null,
    h(
      'div',
      { class: 'form-grid' },
      h('label', { class: 'field' }, h('span', {}, 'Name'), name),
      h(
        'div',
        { class: 'row', style: { gap: '24px', alignItems: 'flex-end' } },
        h('label', { class: 'field' }, h('span', {}, 'Deadline (optional)'), due),
        h('div', { class: 'field' }, h('span', {}, 'Colour'), colorPicker(color, (c) => (color = c))),
      ),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: save }, 'Create'), h('button', { class: 'btn ghost', onclick: onCancel }, 'Cancel')),
      h('p', { class: 'hint' }, 'Tip: ask Claude to plan it. Say what it is, the deadline, and how much there is (slides, pages, chapters), and it sets up the sub-tasks and daily targets for you.'),
    ),
  );
}

async function projectsPage(arg) {
  if (arg && /^\d+$/.test(arg)) return projectPage(Number(arg));
  const { today: key, projects } = await api('/projects');
  const active = projects.filter((p) => p.status === 'active');
  const paused = projects.filter((p) => p.status === 'paused');
  const done = projects.filter((p) => p.status === 'done');
  const formSlot = h('div', { class: 'form-slot' });
  const closeForm = () => formSlot.replaceChildren();
  const openForm = () => formSlot.replaceChildren(newProjectForm(closeForm));
  const neglected = active.filter((p) => p.neglectedDays !== null);

  const head = h(
    'div',
    { class: 'page-head' },
    h(
      'div',
      {},
      h('h1', {}, 'Projects'),
      h('p', {}, active.length ? `${active.length} active · ${active.filter(answeredToday).length} of ${active.length} answered today` : 'The longer things you’re working on, step by step.'),
    ),
    h('button', { class: 'btn primary', onclick: openForm }, icon('plus'), 'New project'),
  );

  if (projects.length === 0) {
    return [
      head,
      formSlot,
      card(
        'No projects yet',
        null,
        h('p', { class: 'hint' }, 'A project is something that runs for weeks: an exam, a side project, a tournament. Split it into sub-tasks, measured (“120 slides”) or done-or-not (“Book the venue”), and track what you do on it each day.'),
        h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn soft', onclick: openForm }, icon('plus'), 'Start a project')),
      ),
    ];
  }

  const grid = (list) => h('div', { class: 'project-grid' }, list.map((p) => projectCard(p, key)));
  return [
    head,
    formSlot,
    neglected.length
      ? h(
          'div',
          { class: 'callout', style: { marginBottom: '16px' } },
          'Not touched lately: ',
          neglected.flatMap((p, i) => [i ? ', ' : '', h('a', { href: `#projects/${p.id}`, dir: 'auto' }, p.name), ` (${p.neglectedDays} days)`]),
          '. Pause one if it’s on hold for now.',
        )
      : null,
    active.length ? grid(active) : h('p', { class: 'empty' }, 'No active projects.'),
    paused.length ? [h('h3', { class: 'section-title' }, 'Paused'), grid(paused)] : null,
    done.length ? h('details', { class: 'finished' }, h('summary', {}, `Finished (${done.length})`), grid(done)) : null,
  ];
}

// One project --------------------------------------------------------------------

function subtaskEditor(s) {
  const title = h('input', { type: 'text', dir: 'auto', value: s.title, 'aria-label': 'Title', maxlength: 200 });
  const total = h('input', { type: 'number', min: 1, value: s.total ?? '', placeholder: 'How many', 'aria-label': 'How many (empty for a checkbox)', style: { width: '110px' } });
  const unit = h('input', { type: 'text', value: s.unit ?? '', placeholder: 'slides', 'aria-label': 'Unit', style: { width: '110px' }, maxlength: 30 });
  const due = h('input', { type: 'date', value: s.due ?? '', 'aria-label': 'Due date' });
  const save = () =>
    act(() =>
      api(`/subtasks/${s.id}`, {
        method: 'PATCH',
        body: { title: title.value, total: total.value ? Number(total.value) : null, unit: total.value ? unit.value || null : null, due: due.value || null },
      }),
    );
  return h(
    'li',
    { class: 'sub-edit' },
    h('div', { class: 'row' }, title, total, unit, due),
    h('div', { class: 'row' }, h('button', { class: 'btn primary sm', onclick: save }, 'Save'), h('button', { class: 'btn ghost sm', onclick: () => render() }, 'Cancel')),
  );
}

/** Element.append writes null as text; h() skips it, and so does this. */
const append = (el, ...children) => el.append(...children.filter((c) => c !== null && c !== undefined && c !== false));

function subtaskRow(s, p, key) {
  const color = projectColor(p);
  const row = h('li', { class: 'sub-row' });
  const remove = () => {
    if (!confirm(`Delete "${s.title}" with its progress and plan? This can't be undone.`)) return;
    act(() => api(`/subtasks/${s.id}`, { method: 'DELETE' }));
  };
  const tools = h(
    'div',
    { class: 'row sub-tools' },
    h('button', { class: 'btn ghost sm', onclick: () => row.replaceWith(subtaskEditor(s)) }, 'Edit'),
    h('button', { class: 'icon-btn', title: 'Delete sub-task', 'aria-label': `Delete ${s.title}`, onclick: remove }, '×'),
  );
  const notes = [];
  if (s.due) notes.push(dueText(s.due, key));
  if (s.total !== null && s.remaining > 0 && s.pace?.perDay) notes.push(`about ${amountText(s.pace.perDay, s.unit)} a day to make it`);
  if (s.plan) notes.push(planText(s));
  const notesLine = notes.length ? h('div', { class: 'sub-notes' }, notes.join(' · ')) : null;

  if (s.total === null) {
    append(
      row,
      h('input', {
        type: 'checkbox',
        checked: s.done >= 1,
        'aria-label': `Done: ${s.title}`,
        onchange: (e) => act(() => api(`/subtasks/${s.id}`, { method: 'PATCH', body: { done: e.target.checked, day: key } })),
      }),
      h('div', { class: 'grow' }, h('div', { class: `sub-title${s.done >= 1 ? ' done' : ''}`, dir: 'auto' }, s.title), notesLine, targetTaskAction(p, s, key)),
      s.todayTarget !== null && s.done < 1 ? h('span', { class: 'badge accent' }, 'planned today') : null,
      tools,
    );
    return row;
  }

  const input = h('input', { type: 'number', min: 0, value: s.doneToday > 0 ? s.doneToday : '', placeholder: '0', 'aria-label': `${s.title}: how many today` });
  const saveToday = () => {
    const n = input.value === '' ? 0 : Number(input.value);
    if (!Number.isInteger(n) || n < 0) return say('Give a whole number', true);
    if (n === Math.max(0, s.doneToday)) return;
    act(() => api(`/subtasks/${s.id}/progress`, { method: 'PUT', body: { day: key, amount: n } }));
  };
  input.addEventListener('change', saveToday);
  input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
  append(
    row,
    h(
      'div',
      { class: 'grow' },
      h('div', { class: 'sub-line' }, h('span', { class: 'sub-title', dir: 'auto' }, s.title), h('span', { class: 'num sub-count' }, subtaskSummary(s))),
      progressBar(s.fraction, color, `${s.title}: ${subtaskSummary(s)}`),
      notesLine,
      h('div', { class: 'row sub-actions' }, targetTaskAction(p, s, key), suggestButton(p, s, key)),
    ),
    h(
      'label',
      { class: 'today-box', title: 'How many you did today' },
      h('span', { class: 'lbl' }, 'Today'),
      input,
      s.todayTarget !== null ? h('span', { class: 'target num' }, `of ${s.todayTarget}`) : null,
    ),
    tools,
  );
  return row;
}

function addSubtaskForm(p) {
  const title = h('input', { type: 'text', dir: 'auto', placeholder: 'Lecture slides, past papers, book the venue…', 'aria-label': 'New sub-task', maxlength: 200 });
  const total = h('input', { type: 'number', min: 1, placeholder: 'How many', 'aria-label': 'How many (leave empty for a checkbox)', style: { width: '110px' } });
  const unit = h('input', { type: 'text', placeholder: 'slides', 'aria-label': 'Unit', style: { width: '110px' }, maxlength: 30 });
  const due = h('input', { type: 'date', 'aria-label': 'Due date (optional)' });
  const add = oneAtATime(() =>
    act(async () => {
      if (!title.value.trim()) throw new Error('Give the sub-task a title');
      await api(`/projects/${p.id}/subtasks`, {
        method: 'POST',
        body: { title: title.value, total: total.value ? Number(total.value) : null, unit: total.value ? unit.value || null : null, due: due.value || null },
      });
    }));
  for (const input of [title, total, unit]) input.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  return h(
    'div',
    { class: 'add-sub' },
    h('div', { class: 'row' }, h('div', { class: 'grow-input' }, title), total, unit, due, h('button', { class: 'btn primary', onclick: add }, 'Add')),
    h('p', { class: 'hint' }, 'Give how many (120 slides, 300 pages) for a progress bar, or leave it empty for something that’s just done or not.'),
  );
}

function todayNoteCard(p, key) {
  const note = h('textarea', { dir: 'auto', placeholder: 'What did you do on it today?', 'aria-label': 'What you did today', maxlength: 1000 });
  note.value = p.today?.note ?? '';
  const skipped = Boolean(p.today?.skipped);
  const toggle = () => {
    const body = { skipped: !skipped };
    if (note.value !== (p.today?.note ?? '')) body.note = note.value;
    return act(() => api(`/projects/${p.id}/days/${key}`, { method: 'PUT', body }));
  };
  return card(
    'Today',
    skipped ? 'Nothing today' : p.today?.note ? 'Saved' : 'Not answered yet',
    note,
    h(
      'div',
      { class: 'row', style: { marginTop: '10px' } },
      h('button', { class: 'btn primary sm', onclick: () => act(() => api(`/projects/${p.id}/days/${key}`, { method: 'PUT', body: { note: note.value } })) }, 'Save'),
      h(
        'button',
        { class: `btn sm${skipped ? ' soft' : ''}`, onclick: toggle },
        skipped ? 'Undo “nothing today”' : 'Nothing today',
      ),
    ),
  );
}

function suggestButton(p, s, key) {
  if (s.total === null || s.remaining <= 0 || p.status !== 'active') return null;
  return h('button', { class: 'btn sm soft', 'aria-label': 'Suggest targets for ' + s.title,
    onclick: () => paceDialog(s, key, s.due ?? p.due, true) }, icon('plan'), 'Suggest targets');
}

function paceDialog(s, key, due, timed = false) {
  if (document.querySelector('dialog[open]')) return;
  const max = shiftDay(key, 365);
  const through = h('input', { type: 'date', min: key, max, value: due && due >= key ? (due > max ? max : due) : shiftDay(key, 6) });
  const minutes = h('input', { type: 'number', min: 1, max: 1440, value: 30, oninput: preview });
  const cost = h('input', { type: 'number', min: 0.1, max: 1440, step: 0.1, value: 5, oninput: preview });
  const from = h('input', { type: 'time', value: '09:00', oninput: preview });
  const until = h('input', { type: 'time', value: '21:00', oninput: preview });
  const field = (name, input) => h('label', { class: 'field' }, h('span', {}, name), input);
  const budget = timed ? h('div', { class: 'pace-budget' },
    field('Minutes per day', minutes), field('Minutes per unit', cost), field('From', from), field('Until', until)) : null;
  const dates = h('div', { class: 'pace-days' });
  const summary = h('div', { class: 'pace-summary', role: 'status' });
  const error = h('div', { role: 'alert', class: 'capture-error' });
  const endpoint = '/subtasks/' + s.id + '/pace';
  let rows = [];
  let revision = 0;
  let ready;
  let timer;
  const apply = h('button', { class: 'btn primary', disabled: true, onclick: oneAtATime(async () => {
    if (!ready) return;
    const body = ready;
    apply.disabled = true;
    controls.disabled = true;
    try {
      await api(endpoint, { method: 'PUT', body });
      dialog.close();
      say('Daily targets saved');
      await render();
    } catch (e) {
      controls.disabled = false;
      ready = null;
      error.replaceChildren(e.message, ' ', h('button', { class: 'btn sm', onclick: preview }, 'Refresh preview'));
    }
  }) }, 'Save targets');
  function preview() {
    const ticket = ++revision;
    clearTimeout(timer);
    apply.disabled = true;
    ready = null;
    error.replaceChildren();
    for (const row of rows) {
      row.value.replaceChildren();
      row.detail.replaceChildren();
    }
    const days = rows.filter((r) => r.box.checked).map((r) => r.day);
    if (!days.length) {
      summary.textContent = rows.length ? 'Choose at least one available day.' : 'Choose an end date within the next year.';
      return;
    }
    summary.textContent = 'Calculating targets…';
    const body = { days, through: through.value };
    if (timed) {
      if (![minutes, cost, from, until].every((input) => input.value && input.validity.valid) || from.value >= until.value) {
        summary.textContent = 'Enter positive minutes and a start time before the end time.';
        return;
      }
      body.budget = { dailyMinutes: Number(minutes.value), minutesPerUnit: Number(cost.value), from: from.value, until: until.value };
    }
    timer = setTimeout(async () => {
      try {
        const plan = await api(endpoint, { method: 'POST', body });
        if (ticket !== revision) return;
        const before = new Map(plan.previous.map((t) => [t.day, t.amount]));
        const after = new Map(plan.targets.map((t) => [t.day, t]));
        for (const row of rows) {
          const old = before.get(row.day);
          const target = after.get(row.day);
          const amount = target?.amount || 0;
          if (timed && target) {
            const effort = Math.round(target.extra * body.budget.minutesPerUnit * 10) / 10;
            row.detail.textContent = target.capacity ? `${effort} of ${target.minutes} min` : 'No unit fits';
          }
          row.value.replaceChildren(old && old !== amount ? h('s', { class: 'hint' }, old) : '',
            ' ', amount ? (timed ? amountText(amount, plan.unit) : String(amount)) : old ? 'Remove' : '—');
        }
        const n = plan.targets.filter((t) => t.extra > 0).length;
        const low = n ? Math.floor(plan.available / n) : 0;
        const high = n ? Math.ceil(plan.available / n) : 0;
        const fits = plan.available - plan.unscheduled;
        const headline = timed ? (n ? `${amountText(fits, plan.unit)} across ${n} day${n === 1 ? '' : 's'}` : 'No available time fits a full unit.')
          : `${amountText(plan.available, plan.unit)} over ${n} day${n === 1 ? '' : 's'} · ${low === high ? low : low + '–' + high} per day`;
        summary.replaceChildren(h('strong', {}, plan.available ? headline : 'Later targets already cover the remaining work.'));
        if (timed) {
          const today = after.get(key);
          if (today?.extra) summary.append(h('p', {}, 'Today · ', amountText(today.extra, plan.unit), ' more'));
          if (plan.unscheduled) summary.append(h('p', { class: 'pace-warning' }, amountText(plan.unscheduled, plan.unit),
            ' left unscheduled. Allow more time or add days.'));
          if (plan.afterDeadline) summary.append(h('p', { class: 'pace-warning' },
            amountText(plan.afterDeadline, plan.unit) + ' scheduled after the deadline.'));
          if (plan.reservedLate) summary.append(h('p', { class: 'pace-warning' },
            amountText(plan.reservedLate, plan.unit) + ' in existing targets fall after the deadline.'));
          apply.textContent = plan.unscheduled ? 'Save partial plan' : 'Save targets';
        }
        if (plan.reserved) summary.append(h('p', { class: 'hint' }, amountText(plan.reserved, plan.unit) + ' scheduled after this date will stay in place.'));
        if (plan.doneToday > 0 && days.includes(key)) summary.append(h('p', { class: 'hint' }, `Today’s total includes ${plan.doneToday} already done.`));
        if (n) {
          ready = { ...body, version: plan.version };
          apply.disabled = false;
        }
      } catch (e) { if (ticket === revision) { summary.replaceChildren(); error.textContent = e.message; } }
    }, 120);
  }
  function calendar() {
    const checked = new Map(rows.map((r) => [r.day, r.box.checked]));
    rows = [];
    if (through.value >= key && through.value <= max) {
      for (let day = key; day <= through.value; day = shiftDay(day, 1)) {
        const box = h('input', { type: 'checkbox', checked: checked.get(day) ?? true, onchange: preview });
        const value = h('span', { class: 'num' });
        rows.push({ day, box, value, detail: h('small') });
      }
    }
    dates.replaceChildren(...rows.map(({ day, box, value, detail }) =>
      h('label', { class: 'template-block' }, box, h('span', {}, day === key ? 'Today' : shortDay(day), timed ? detail : null), value)));
    preview();
  }
  through.oninput = calendar;
  const pick = (label, weekdays) => h('button', { class: 'btn sm', onclick: () => {
    for (const r of rows) r.box.checked = !weekdays || ![0, 6].includes(new Date(parseDay(r.day)).getDay());
    preview();
  } }, label);
  const controls = h('fieldset', { class: 'pace-controls' },
    budget, field('Plan through', through),
    h('div', { class: 'row' }, pick('Every day', false), pick('Mon–Fri', true)),
    summary, dates);
  const dialog = h('dialog', { class: 'task-dialog templates pace-dialog', 'aria-label': timed ? 'Suggest targets' : 'Set project pace' },
    h('div', { class: 'stack' },
      h('h2', {}, timed ? 'Suggest daily targets' : 'Set daily pace'),
      h('p', {}, h('strong', { dir: 'auto' }, s.title), ' · ', amountText(s.remaining, s.unit), ' left',
        due ? (due < key ? ' · Overdue since ' : ' · Due ') + shortDay(due) : ''),
      timed ? h('p', { class: 'hint' }, 'Adjust the estimates for this item. Only time left outside your planned blocks counts. Saving targets won’t reserve time.') : null,
      controls, error,
      h('div', { class: 'pace-footer' },
        h('p', { class: 'hint' }, 'Saving replaces targets through this date and clears unchecked days. Progress stays intact.'),
        h('div', { class: 'capture-actions' }, h('button', { class: 'btn', onclick: () => dialog.close() }, 'Cancel'), apply))));
  dialog.onclose = () => { revision++; clearTimeout(timer); dialog.remove(); };
  document.body.append(dialog);
  dialog.showModal();
  calendar();
}

function planTab(p, key) {
  const marks = { met: '✓', partly: '~', missed: '✗', pending: '' };
  const words = { met: 'Met', partly: 'Partly', missed: 'Missed', pending: 'To do' };
  const planned = p.subtasks.filter((s) => s.plan);
  const cards = p.subtasks.map((s) => {
    const days = s.plan?.days ?? [];
    const past = days.filter((d) => d.day < key);
    const shown = [...past.slice(-7), ...days.filter((d) => d.day >= key)];
    const day = h('input', { type: 'date', min: key, 'aria-label': `Day to plan for ${s.title}` });
    const amount = h('input', { type: 'number', min: 1, value: s.total === null ? 1 : '', placeholder: s.unit ?? 'how many', 'aria-label': 'How many', style: { width: '100px' }, disabled: s.total === null });
    const addDay = () =>
      act(async () => {
        if (!day.value) throw new Error('Pick a day');
        const n = Number(amount.value);
        if (!Number.isInteger(n) || n < 1) throw new Error('Give how many to do that day');
        await api(`/subtasks/${s.id}/targets/${day.value}`, { method: 'PUT', body: { amount: n } });
      });
    return card(
      s.title,
      s.plan ? cap(planText(s)) : 'No plan yet',
      s.remaining > 0 && s.total !== null ? h('div', { class: 'row', style: { marginBottom: '10px' } },
        suggestButton(p, s, key), h('button', { class: 'btn sm', onclick: () => paceDialog(s, key, s.due ?? p.due) }, 'Set daily pace')) : null,
      shown.length
        ? h(
            'table',
            { class: 'plan-table target-plan' },
            h('thead', {}, h('tr', {}, h('th', {}, 'Day'), h('th', {}, 'Target'), h('th', {}, 'Done'), h('th', {}, h('span', { class: 'sr' }, 'Result or task')))),
            h(
              'tbody',
              {},
              shown.map((d) => {
                const input = h('input', { type: 'number', min: 0, value: d.target, 'aria-label': `Target for ${shortDay(d.day)}` });
                input.addEventListener('change', () => act(() => api(`/subtasks/${s.id}/targets/${d.day}`, { method: 'PUT', body: { amount: Number(input.value) || 0 } })));
                return h(
                  'tr',
                  { class: d.day === key ? 'is-today' : '' },
                  h('td', {}, d.day === key ? 'Today' : shortDay(d.day)),
                  h('td', {}, s.total === null ? 'Do it' : input),
                  h('td', { class: 'num' }, s.total === null ? (d.done >= 1 ? 'Done' : '—') : d.done),
                  h('td', { class: `mark ${d.result}`, title: words[d.result] }, marks[d.result], targetTaskAction(p, s, d.day, d)),
                );
              }),
            ),
          )
        : h('p', { class: 'empty' }, 'Nothing planned for it.'),
      past.length > 7 ? h('p', { class: 'hint' }, `And ${past.length - 7} earlier day(s).`) : null,
      s.remaining > 0 ? h('div', { class: 'row', style: { marginTop: '12px' } }, day, amount, h('button', { class: 'btn sm', onclick: addDay }, 'Plan a day')) : null,
    );
  });
  return [
    planned.length === 0
      ? h('div', { class: 'callout', style: { marginBottom: '16px' } }, 'Plan a single day or spread the remaining work over your available days.')
      : h('p', { class: 'hint', style: { marginBottom: '12px' } }, 'Individual targets save as you edit. Enter 0 to remove a day. Set daily pace previews changes first.'),
    p.subtasks.length ? h('div', { class: 'project-grid wide' }, cards) : h('p', { class: 'empty' }, 'Add sub-tasks first.'),
  ];
}

async function historyTab(p) {
  const end = noteJump?.hash === location.hash && noteJump.kind === 'project' ? noteJump.date : null;
  const days = await api(`/projects/${p.id}/history` + (end ? '?date=' + end : ''));
  const byId = new Map(p.subtasks.map((s) => [s.id, s]));
  if (days.length === 0) return card('History', null, h('p', { class: 'empty' }, 'Nothing yet. What you do each day shows up here.'));
  return card(
    'History',
    end ? '90 days through ' + longDate(end) : 'The last 90 days',
    h(
      'ul',
      { class: 'list history' },
      days.map((d) =>
        h(
          'li',
          {},
          h('span', { class: 'time' }, shortDay(d.day)),
          h(
            'div',
            { class: 'grow' },
            h(
              'div',
              { class: 'chips' },
              d.progress.map((x) => {
                const s = byId.get(x.subtaskId);
                const what = !s ? String(x.amount) : s.total === null ? `✓ ${s.title}` : `${x.amount > 0 ? '+' : ''}${amountText(x.amount, s.unit)} · ${s.title}`;
                return h('span', { class: 'chip static', dir: 'auto' }, what);
              }),
              d.skipped ? h('span', { class: 'chip static' }, 'Nothing today') : null,
            ),
            d.note ? h('p', { class: 'history-note', dir: 'auto', 'data-source': 'project-' + d.day }, d.note) : null,
          ),
        ),
      ),
    ),
  );
}

/** The words that make PC time count toward a project, with today's total. */
function matchCard(p, patch) {
  const input = h('input', {
    type: 'text',
    dir: 'auto',
    value: (p.match ?? []).join(', '),
    placeholder: 'AWS Certified, aws.amazon.com, FoxitPDFReader',
    'aria-label': 'Words that count toward this project',
  });
  input.addEventListener('change', () => patch({ match: input.value }));
  input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
  return card(
    'Counts automatically',
    p.match?.length ? `${duration(p.pcMs ?? 0)} on the PC today` : 'Off',
    h('p', { class: 'hint' }, 'PC time counts toward this project when a window title contains one of these, or the site, app, or editor workspace is one. Separate them with commas. Idle time never counts.'),
    h('div', { class: 'add-row' }, input),
  );
}

async function projectPage(id) {
  const key = today();
  const p = await api(`/projects/${id}?date=${key}`);
  const color = projectColor(p);
  const patch = (body) => act(() => api(`/projects/${p.id}`, { method: 'PATCH', body }));
  const rename = () => {
    const name = prompt('Rename the project', p.name);
    if (name && name.trim() && name.trim() !== p.name) patch({ name });
  };
  const remove = () => {
    if (!confirm(`Delete "${p.name}" with all its sub-tasks, progress, and plan? This can't be undone.`)) return;
    act(async () => {
      await api(`/projects/${p.id}`, { method: 'DELETE' });
      location.hash = '#projects';
    });
  };
  const due = h('input', { type: 'date', value: p.due ?? '', 'aria-label': 'Deadline' });
  due.addEventListener('change', () => patch({ due: due.value || null }));
  const statusSeg = h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': 'Status' },
    [['active', 'Active'], ['paused', 'Paused'], ['done', 'Finished']].map(([value, label]) =>
      h('button', { class: p.status === value ? 'on' : '', 'aria-pressed': p.status === value ? 'true' : 'false', onclick: () => p.status !== value && patch({ status: value }) }, label),
    ),
  );
  const tab = projectTabs.get(p.id) ?? 'overview';
  const tabs = h(
    'div',
    { class: 'seg tabs', role: 'tablist', 'aria-label': 'Project view' },
    [['overview', 'Sub-tasks'], ['plan', 'Plan'], ['history', 'History']].map(([value, label]) =>
      h('button', { role: 'tab', class: tab === value ? 'on' : '', 'aria-selected': tab === value ? 'true' : 'false', onclick: () => (projectTabs.set(p.id, value), render()) }, label),
    ),
  );

  const planned = p.subtasks.filter((s) => s.plan);
  const behind = planned.filter((s) => s.plan.ahead < 0).length;
  const late = Boolean(p.due && p.projectedFinish && p.projectedFinish > p.due);

  let body;
  if (tab === 'plan') body = planTab(p, key);
  else if (tab === 'history') body = await historyTab(p);
  else
    body = h(
      'div',
      { class: 'grid cols-2' },
      card(
        'Sub-tasks',
        p.subtasks.length ? `${p.subtasks.filter((s) => s.fraction >= 1).length} of ${p.subtasks.length} finished` : null,
        p.subtasks.length ? h('ul', { class: 'list subs' }, p.subtasks.map((s) => subtaskRow(s, p, key))) : h('p', { class: 'empty' }, 'No sub-tasks yet. Add the first one below.'),
        addSubtaskForm(p),
      ),
      h('div', { class: 'stack' }, todayNoteCard(p, key), matchCard(p, patch)),
    );

  return [
    h('a', { class: 'btn ghost sm back-link', href: '#projects' }, icon('left'), 'All projects'),
    h(
      'div',
      { class: 'page-head' },
      h('div', {}, h('h1', { dir: 'auto', class: 'project-title' }, h('i', { class: 'dot', style: { background: color } }), p.name), h('p', {}, [p.due ? dueText(p.due, key) : 'no deadline', workedText(p, key)].join(' · '))),
      h('div', { class: 'row' }, h('button', { class: 'btn ghost sm', onclick: rename }, 'Rename'), h('button', { class: 'btn ghost sm danger', onclick: remove }, 'Delete')),
    ),
    h(
      'div',
      { class: 'stats' },
      h('div', { class: 'stat' }, h('div', { class: 'label' }, 'Done'), h('div', { class: 'value' }, pct(p.fraction)), progressBar(p.fraction, color, `${pct(p.fraction)} done`)),
      stat(
        'Finish at this pace',
        p.fraction >= 1 ? 'Finished' : p.projectedFinish ? shortDay(p.projectedFinish) : '—',
        p.fraction >= 1 ? null : p.projectedFinish ? (p.due ? (late ? 'after the deadline' : 'before the deadline') : 'from the last 7 days') : 'nothing done in the last week',
        late ? 'dawn' : '',
      ),
      stat('Plan', planned.length ? (behind ? `${behind} sub-task${behind === 1 ? '' : 's'} behind` : 'On track') : '—', planned.length ? `${planned.length} sub-task${planned.length === 1 ? '' : 's'} planned` : 'no plan yet', behind ? 'dawn' : ''),
      p.neglectedDays !== null
        ? stat('Not touched', `${p.neglectedDays} days`, 'pause it if it’s on hold', 'dawn')
        : stat('Last worked', p.lastWorked ? (p.lastWorked === key ? 'Today' : shortDay(p.lastWorked)) : '—'),
    ),
    h(
      'div',
      { class: 'project-controls' },
      tabs,
      h('span', { class: 'spacer' }),
      h('label', { class: 'row control' }, h('span', {}, 'Deadline'), due),
      statusSeg,
      colorPicker(p.color ?? PROJECT_COLORS[0], (c) => patch({ color: c })),
    ),
    body,
  ];
}

// Projects in the daily rhythm ----------------------------------------------------

/**
 * The evening question: what did you do on each active project today? Saves as you go
 * and updates in place (no redraw), so Tab from the count to the note keeps your place.
 */
function eveningProjectsCard(key, projects, onCount) {
  const active = projects.filter((p) => p.status === 'active');
  if (active.length === 0) return null;
  const note = h('p', {});
  const answered = new Map(active.map((p) => [p.id, answeredToday(p)]));
  const reviewedKey = 'reviewed:' + key;
  const list = h('div', { class: 'ep-list', id: 'project-answers' });
  const toggle = h('button', { type: 'button', class: 'btn sm soft', 'aria-controls': list.id });
  const blocks = new Map();
  const sayCount = () => {
    const n = [...answered.values()].filter(Boolean).length;
    note.textContent = n === active.length ? 'All answered' : `${n} of ${active.length} answered`;
    onCount?.(n);
    const hidden = [...blocks.values()].filter((block) => block.hidden).length;
    toggle.hidden = !n;
    toggle.textContent = hidden ? 'Show reviewed' : 'Hide reviewed';
    toggle.setAttribute('aria-expanded', String(!hidden));
    list.hidden = hidden === active.length;
  };
  // Filter on load and explicit toggles only. Saving a field must not move
  // the row while someone is still entering progress or tabbing to a note.
  for (const p of active) {
    const block = eveningProjectBlock(p, key, (updated) => {
      answered.set(updated.id, answeredToday(updated));
      sayCount();
    });
    blocks.set(p.id, block);
    list.append(block);
  }
  const showReviewed = (show) => {
    for (const [id, block] of blocks) block.hidden = !show && answered.get(id);
    sayCount();
  };
  toggle.onclick = () => {
    const show = toggle.getAttribute('aria-expanded') === 'false';
    drafts.write(reviewedKey, show || null);
    showReviewed(show);
  };
  showReviewed(!onCount || drafts.get(reviewedKey));
  const isToday = key === today();
  return h(
    'section',
    { class: 'card evening-projects' },
    h('header', {}, h('h2', {}, isToday ? 'What did you do on your projects today?' : 'Your projects that day'), note),
    onCount ? toggle : null,
    list,
  );
}

function eveningProjectBlock(project, key, onChange) {
  let p = project;
  const color = projectColor(p);
  const bar = progressBar(p.fraction, color, `${p.name}: ${pct(p.fraction)} done`, 'mini');
  const percent = h('span', { class: 'num ep-pct' }, pct(p.fraction));
  const status = h('span', { class: 'ep-status' });
  const skip = h('button', { class: 'btn sm' });
  const noteInput = h('input', { type: 'text', dir: 'auto', placeholder: 'What did you do on it? (optional)', 'aria-label': `${p.name}: what you did`, maxlength: 1000 });
  noteInput.value = p.today?.note ?? '';
  const counts = new Map();

  const sync = (updated) => {
    p = updated;
    const value = Math.round(p.fraction * 100);
    bar.firstChild.style.width = `${value}%`;
    bar.setAttribute('aria-valuenow', value);
    percent.textContent = pct(p.fraction);
    for (const s of p.subtasks) counts.get(s.id)?.(s);
    const worked = answeredToday(p);
    status.textContent = p.today?.skipped ? 'Nothing today' : worked ? '✓ Answered' : '';
    status.className = `ep-status${p.today?.skipped ? ' skipped' : worked ? ' done' : ''}`;
    skip.textContent = p.today?.skipped ? 'Undo' : 'Nothing today';
    skip.classList.toggle('soft', Boolean(p.today?.skipped));
    onChange(p);
  };
  const save = async (path, body, method = 'PUT') => {
    try {
      sync(await api(path, { method, body }));
    } catch (error) {
      handle(error);
    }
  };
  // A click on Nothing today first blurs the note. Finish that save before
  // toggling the status so the note cannot arrive late and undo the skip.
  let pending = Promise.resolve();
  const saveDay = (body) => {
    pending = pending.then(() => save(`/projects/${p.id}/days/${key}`, body));
    return pending;
  };
  noteInput.addEventListener('change', () => saveDay({ note: noteInput.value }));
  noteInput.addEventListener('keydown', (e) => e.key === 'Enter' && noteInput.blur());
  skip.addEventListener('click', oneAtATime(() => saveDay({ skipped: !p.today?.skipped })));

  // Sub-tasks still open, plus any you finished today: the rest needs no answer.
  const open = p.subtasks.filter((s) => s.remaining > 0 || s.doneToday !== 0);
  const rows = open.map((s) => {
    if (s.total === null) {
      const box = h('input', {
        type: 'checkbox',
        checked: s.done >= 1,
        'aria-label': `Done: ${s.title}`,
        onchange: (e) => save(`/subtasks/${s.id}`, { done: e.target.checked, day: key }, 'PATCH'),
      });
      return h('label', { class: 'ep-sub check' }, box, h('span', { class: 'grow', dir: 'auto' }, s.title), s.todayTarget !== null ? h('span', { class: 'badge accent' }, 'planned today') : null);
    }
    const count = h('span', { class: 'num ep-count' });
    const target = h('span', { class: 'num ep-target' });
    counts.set(s.id, (x) => {
      count.textContent = `${x.done} / ${amountText(x.total, x.unit)}`;
      target.textContent = x.todayTarget !== null ? `of ${x.todayTarget}` : '';
      target.classList.toggle('met', x.todayTarget !== null && x.doneToday >= x.todayTarget);
    });
    counts.get(s.id)(s);
    const input = h('input', { type: 'number', min: 0, value: s.doneToday > 0 ? s.doneToday : '', placeholder: '0', 'aria-label': `${s.title}: how many ${s.unit ?? ''} today` });
    input.addEventListener('change', () => {
      const n = input.value === '' ? 0 : Number(input.value);
      if (!Number.isInteger(n) || n < 0) return say('Give a whole number', true);
      save(`/subtasks/${s.id}/progress`, { day: key, amount: n });
    });
    input.addEventListener('keydown', (e) => e.key === 'Enter' && input.blur());
    return h('div', { class: 'ep-sub' }, h('span', { class: 'grow', dir: 'auto' }, s.title, h('small', {}, count)), h('label', { class: 'ep-today' }, input, h('span', { class: 'unit' }, s.unit ?? ''), target));
  });

  const block = h(
    'div',
    { class: 'ep-block' },
    h('div', { class: 'ep-head' }, h('i', { class: 'dot', style: { background: color } }), h('a', { href: `#projects/${p.id}`, dir: 'auto', class: 'grow' }, p.name), status, bar, percent),
    p.neglectedDays !== null && !answeredToday(p) ? h('p', { class: 'pc-warn' }, `Not touched in ${p.neglectedDays} days`) : null,
    // The PC already knows how long you spent on it; you only say how far you got.
    project.pcMs ? h('p', { class: 'hint' }, `${duration(project.pcMs)} on it at the PC today. How far did you get?`) : null,
    rows.length ? h('div', { class: 'ep-subs' }, rows) : null,
    h('div', { class: 'ep-note' }, noteInput, skip),
  );
  sync(p);
  return block;
}

/** A short look at your projects for the morning page and Today: targets, warnings, progress. */
function projectsGlanceCard(key, projects, { title = 'Projects', morning = false } = {}) {
  const active = projects.filter((p) => p.status === 'active');
  if (active.length === 0) return null;
  const targets = active.flatMap((p) => p.subtasks.filter((s) => s.todayTarget !== null && (s.total !== null || s.done < 1)).map((s) => ({ p, s })));
  const neglected = active.filter((p) => p.neglectedDays !== null && !answeredToday(p));
  const answered = active.filter(answeredToday).length;
  return card(
    title,
    morning ? `${active.length} active` : `${answered} of ${active.length} answered today`,
    targets.length
      ? h(
          'div',
          { class: 'glance-targets' },
          h('h3', {}, morning ? "Today's targets" : 'Targets today'),
          h(
            'ul',
            { class: 'list' },
            targets.map(({ p, s }) => {
              const met = (s.total === null ? s.done : s.doneToday) >= s.todayTarget;
              return h(
                'li',
                { class: `task${met ? ' done' : ''}` },
                h('i', { class: 'dot', style: { background: projectColor(p) } }),
                h('span', { class: 'grow text', dir: 'auto' }, s.total === null ? s.title : `${amountText(s.todayTarget, s.unit)} · ${s.title}`),
                h('span', { class: 'time' }, s.total === null ? (met ? 'done' : '') : `${Math.max(0, s.doneToday)} done`),
                targetTaskAction(p, s, key),
              );
            }),
          ),
        )
      : null,
    neglected.length ? h('p', { class: 'pc-warn glance-warn' }, `Not touched lately: ${neglected.map((p) => `${p.name} (${p.neglectedDays} days)`).join(', ')}`) : null,
    h(
      'ul',
      { class: 'pc-subs glance-list' },
      active.map((p) =>
        h(
          'li',
          {},
          h('i', { class: 'dot', style: { background: projectColor(p) } }),
          h('a', { class: 'grow', href: `#projects/${p.id}`, dir: 'auto' }, p.name),
          progressBar(p.fraction, projectColor(p), `${p.name}: ${pct(p.fraction)} done`, 'mini'),
          h('span', { class: 'num pc-count' }, pct(p.fraction)),
        ),
      ),
    ),
  );
}

// ------------------------------------------------------------------ health

const MEAL_NAMES = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };
const mealForNow = () => {
  const hour = new Date().getHours();
  return hour < 11 ? 'breakfast' : hour < 16 ? 'lunch' : hour < 22 ? 'dinner' : 'snack';
};
const round1 = (n) => Math.round(n * 10) / 10;
const kcal = (n) => `${Math.round(n).toLocaleString('en-GB')} kcal`;
const grams = (n) => `${round1(n)} g`;
const kg = (n) => `${n.toFixed(1)} kg`;
const signed = (n, unit) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(round1(n)).toFixed(1)} ${unit}`;
/** A number from an input, or null when it's empty. */
const numberOf = (input) => (input.value.trim() === '' ? null : Number(input.value));
const macros = (f) =>
  [f.calories !== null ? kcal(f.calories) : null, f.protein !== null ? `${round1(f.protein)} g protein` : null, f.carbs !== null ? `${round1(f.carbs)} g carbs` : null, f.fat !== null ? `${round1(f.fat)} g fat` : null]
    .filter(Boolean)
    .join(' · ');

function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children.flat(Infinity)) if (c) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

function targetSub(value, target, format) {
  if (!target) return 'set a daily target below';
  const left = target - value;
  return [progressBar(value / target, left < 0 ? 'var(--dawn)' : 'var(--accent)', 'Of the target'), left >= 0 ? `${format(left)} left of ${format(target)}` : `${format(-left)} over ${format(target)}`];
}

function healthStats(v, key) {
  const latest = v.weights.at(-1) ?? null;
  const monthAgo = v.weights.find((w) => w.day >= shiftDay(key, -30) && w.day !== latest?.day);
  const weightSub = latest
    ? [latest.day === key ? 'today' : `on ${shortDay(latest.day)}`, monthAgo ? ` · ${signed(latest.weight - monthAgo.weight, 'kg')} since ${shortDay(monthAgo.day)}` : null]
    : 'not weighed yet';
  return h(
    'div',
    { class: 'stats' },
    stat('Calories', kcal(v.totals.calories), targetSub(v.totals.calories, v.targets.calories, kcal)),
    stat('Protein', grams(v.totals.protein), targetSub(v.totals.protein, v.targets.protein, grams)),
    stat('Carbs · fat', v.foods.some((f) => f.carbs !== null || f.fat !== null) ? `${Math.round(v.totals.carbs)} · ${Math.round(v.totals.fat)} g` : '—', v.foods.length ? `${v.foods.length} thing${v.foods.length === 1 ? '' : 's'} logged` : 'nothing logged yet'),
    stat('Weight', latest ? kg(latest.weight) : '—', weightSub),
    burnedStat(v),
  );
}

/** What the band says you burned that day, against what you ate; nothing when it has no number. */
function burnedStat(v) {
  const b = (v.burned ?? []).find((d) => d.day === v.day);
  if (!b || b.total === null) return null;
  const gap = b.total - v.totals.calories;
  return stat('Burned', kcal(b.total), [b.active !== null ? `${kcal(b.active)} active · ` : '', v.foods.length ? `${kcal(Math.abs(gap))} ${gap >= 0 ? 'more than eaten' : 'over what you burned'}` : 'from the band']);
}

function foodCard(v, key) {
  let meal = mealForNow();
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Meal' });
  const drawSeg = () =>
    seg.replaceChildren(
      ...Object.entries(MEAL_NAMES).map(([m, name]) => h('button', { type: 'button', class: m === meal ? 'on' : '', 'aria-pressed': String(m === meal), onclick: () => { meal = m; drawSeg(); } }, name.replace(/s$/, ''))),
    );
  drawSeg();
  const name = h('input', { type: 'text', dir: 'auto', placeholder: 'What you ate: 2 eggs and toast', 'aria-label': 'What you ate' });
  const field = (label, unit, step = 1) => h('input', { type: 'number', min: 0, step, inputmode: 'decimal', placeholder: unit, 'aria-label': label, class: 'num-in' });
  const cal = field('Calories', 'kcal');
  const protein = field('Protein in grams', 'protein g', 0.1);
  const carbs = field('Carbs in grams', 'carbs g', 0.1);
  const fat = field('Fat in grams', 'fat g', 0.1);

  const send = oneAtATime(async (food) => {
    try {
      await api('/health/foods', { method: 'POST', body: { day: key, meal, ...food } });
      say(`Logged: ${food.name}`);
      await render();
    } catch (error) {
      handle(error);
    }
  });
  const add = () => {
    if (!name.value.trim()) {
      say('Write what you ate', true);
      name.focus();
      return;
    }
    send({ name: name.value.trim(), calories: numberOf(cal), protein: numberOf(protein), carbs: numberOf(carbs), fat: numberOf(fat) });
  };
  for (const input of [name, cal, protein, carbs, fat]) input.addEventListener('keydown', (e) => e.key === 'Enter' && add());

  const recent = v.recent.length
    ? h(
        'div',
        { class: 'field', style: { marginTop: '12px' } },
        h('span', {}, 'Again'),
        h('div', { class: 'chips' }, v.recent.map((f) => h('button', { class: 'chip', dir: 'auto', title: macros(f) || 'No amounts', onclick: () => send({ name: f.name, calories: f.calories, protein: f.protein, carbs: f.carbs, fat: f.fat }) }, icon('plus'), f.name))),
      )
    : null;

  const groups = Object.keys(MEAL_NAMES)
    .map((m) => [m, v.foods.filter((f) => f.meal === m)])
    .filter(([, list]) => list.length);
  const list = groups.length
    ? groups.map(([m, foods]) => {
        const sub = foods.reduce((s, f) => s + (f.calories ?? 0), 0);
        return h(
          'div',
          { class: 'meal-group' },
          h('div', { class: 'meal-head' }, h('h3', {}, MEAL_NAMES[m]), sub ? h('span', { class: 'time' }, kcal(sub)) : null),
          h(
            'ul',
            { class: 'list' },
            foods.map((f) =>
              h(
                'li',
                { class: 'task' },
                h('span', { class: 'grow' }, h('span', { class: 'text', dir: 'auto' }, f.name), h('div', { class: 'hint' }, macros(f) || 'no amounts')),
                h('span', { class: 'time' }, clock(f.at)),
                h('button', {
                  class: 'icon-btn',
                  title: 'Delete',
                  'aria-label': `Delete ${f.name}`,
                  onclick: async () => {
                    try {
                      await api(`/health/foods/${f.id}`, { method: 'DELETE' });
                      await render();
                    } catch (error) {
                      handle(error);
                    }
                  },
                }, '×'),
              ),
            ),
          ),
        );
      })
    : h('p', { class: 'empty' }, key === today() ? 'Nothing logged yet today.' : 'Nothing was logged this day.');

  return card(
    'Food',
    'Log what you ate. Amounts are optional: put in what you know.',
    h(
      'div',
      { class: 'form-grid', style: { gap: '10px' } },
      seg,
      name,
      h('div', { class: 'row food-amounts' }, cal, protein, carbs, fat, h('button', { class: 'btn primary', onclick: add }, icon('plus'), 'Add')),
    ),
    recent,
    h('div', { style: { marginTop: '16px' } }, list),
  );
}

function weightChart(weights) {
  if (weights.length < 2) return h('p', { class: 'empty' }, weights.length ? 'Weigh in on another day to see the trend.' : 'No weigh-ins in the last 90 days.');
  const W = 380, H = 160, L = 38, R = 8, T = 10, B = 22;
  const t = weights.map((w) => parseDay(w.day));
  const ys = weights.map((w) => w.weight);
  const t0 = t[0], t1 = t.at(-1);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const padY = Math.max(0.5, (hi - lo) * 0.15);
  lo -= padY;
  hi += padY;
  const x = (ms) => L + ((ms - t0) / (t1 - t0)) * (W - L - R);
  const y = (kgValue) => T + (1 - (kgValue - lo) / (hi - lo)) * (H - T - B);
  const points = weights.map((w, i) => `${x(t[i]).toFixed(1)},${y(w.weight).toFixed(1)}`).join(' ');
  const ticks = [hi - padY, (hi + lo) / 2, lo + padY];
  return svg(
    'svg',
    { class: 'weight-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Weight from ${kg(ys[0])} to ${kg(ys.at(-1))}` },
    ticks.map((v) => [
      svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid-line' }),
      svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' }, v.toFixed(1)),
    ]),
    svg('text', { x: L, y: H - 6, class: 'axis-text' }, shortDay(weights[0].day)),
    svg('text', { x: W - R, y: H - 6, 'text-anchor': 'end', class: 'axis-text' }, shortDay(weights.at(-1).day)),
    svg('polyline', { points, class: 'trend' }),
    weights.map((w, i) => svg('circle', { cx: x(t[i]), cy: y(w.weight), r: 3.5, class: 'pt' }, svg('title', {}, `${shortDay(w.day)}: ${kg(w.weight)}`))),
  );
}

function weightCard(v, key) {
  const w = v.weighIn;
  const input = (label, unit, value, step = 0.1) => h('label', { class: 'field' }, h('span', {}, label), h('input', { type: 'number', min: 0, step, inputmode: 'decimal', value: value ?? '', placeholder: unit, class: 'num-in' }));
  const weight = input('Weight (kg)', 'kg', w?.weight);
  const fatPct = input('Body fat (%)', '%', w?.bodyFat);
  const waist = input('Waist (cm)', 'cm', w?.waist, 0.5);
  const read = (label) => numberOf(label.querySelector('input'));
  const save = oneAtATime(async () => {
    const value = read(weight);
    if (!value) {
      say('Put in your weight', true);
      return;
    }
    try {
      await api(`/health/weight/${key}`, { method: 'PUT', body: { weight: value, bodyFat: read(fatPct), waist: read(waist) } });
      say('Weigh-in saved');
      await render();
    } catch (error) {
      handle(error);
    }
  });
  for (const label of [weight, fatPct, waist]) label.querySelector('input').addEventListener('keydown', (e) => e.key === 'Enter' && save());

  const recent = [...v.weights].reverse().slice(0, 6);
  return card(
    'Weight and measurements',
    key === today() ? 'One weigh-in a day. Weighing again today replaces it.' : `For ${longDate(key)}.`,
    h(
      'div',
      { class: 'row weigh-row' },
      weight,
      fatPct,
      waist,
      h('button', { class: 'btn primary', onclick: save }, icon('scale'), w ? 'Update' : 'Save'),
      w
        ? h('button', {
            class: 'btn ghost danger',
            onclick: async () => {
              if (!confirm(`Delete the weigh-in for ${longDate(key)}?`)) return;
              try {
                await api(`/health/weight/${key}`, { method: 'DELETE' });
                await render();
              } catch (error) {
                handle(error);
              }
            },
          }, 'Delete')
        : null,
    ),
    h('div', { style: { marginTop: '16px' } }, weightChart(v.weights)),
    recent.length
      ? h(
          'ul',
          { class: 'list', style: { marginTop: '8px' } },
          recent.map((r, i) => {
            const before = recent[i + 1];
            return h(
              'li',
              {},
              h('a', { class: 'grow', href: `#health/${r.day}` }, shortDay(r.day)),
              h('span', { class: 'time' }, [r.bodyFat !== null ? `${round1(r.bodyFat)}% fat` : null, r.waist !== null ? `${round1(r.waist)} cm waist` : null].filter(Boolean).join(' · ')),
              before ? h('span', { class: 'time' }, signed(r.weight - before.weight, 'kg')) : null,
              h('strong', { class: 'num' }, kg(r.weight)),
            );
          }),
        )
      : null,
  );
}

function caloriesWeekCard(v) {
  const target = v.targets.calories;
  const max = Math.max(target ?? 0, ...v.week.map((d) => d.calories), 1);
  const logged = v.week.filter((d) => d.items > 0);
  const avg = logged.length ? logged.reduce((s, d) => s + d.calories, 0) / logged.length : null;
  return card(
    'Last 7 days',
    avg !== null ? `${kcal(avg)} a day on average, over ${logged.length} day${logged.length === 1 ? '' : 's'} logged` : 'Nothing logged this week yet.',
    h(
      'div',
      { class: 'cal-week' },
      v.week.map((d) =>
        h(
          'a',
          { class: `cal-day${d.day === v.day ? ' on' : ''}`, href: `#health/${d.day}`, title: d.items ? `${shortDay(d.day)}: ${kcal(d.calories)}, ${grams(d.protein)} protein` : `${shortDay(d.day)}: nothing logged` },
          h('div', { class: 'cal-bar-box' }, target ? h('div', { class: 'cal-target', style: { bottom: `${(target / max) * 100}%` } }) : null, h('div', { class: `cal-bar${target && d.calories > target ? ' over' : ''}`, style: { height: `${(d.calories / max) * 100}%` } })),
          h('span', {}, WEEKDAY_SHORT(d.day)),
        ),
      ),
    ),
  );
}

function targetsCard(v) {
  const cal = h('input', { type: 'number', min: 1, step: 50, value: v.targets.calories ?? '', placeholder: 'e.g. 2200', class: 'num-in', 'aria-label': 'Calories a day' });
  const protein = h('input', { type: 'number', min: 1, step: 5, value: v.targets.protein ?? '', placeholder: 'e.g. 140', class: 'num-in', 'aria-label': 'Protein grams a day' });
  const save = oneAtATime(async () => {
    try {
      await api('/health/targets', { method: 'PUT', body: { calories: numberOf(cal), protein: numberOf(protein) } });
      say('Targets saved');
      await render();
    } catch (error) {
      handle(error);
    }
  });
  return card(
    'Daily targets',
    'Leave one empty to not track it.',
    h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', {}, 'Calories'), cal), h('label', { class: 'field' }, h('span', {}, 'Protein (g)'), protein), h('button', { class: 'btn', style: { alignSelf: 'end' }, onclick: save }, 'Save')),
  );
}

// Exercise: workouts and their sets, on the Health page's second tab.

const WORKOUT_KINDS = [['strength', 'Strength'], ['run', 'Run'], ['walk', 'Walk'], ['cycle', 'Cycle'], ['swim', 'Swim'], ['sport', 'Sport'], ['other', 'Other']];
const kindName = (k) => WORKOUT_KINDS.find(([v]) => v === k)?.[1] ?? cap(k);
const n1 = (n) => String(round1(n));
const setAmount = (s) =>
  s.reps !== null ? String(s.reps) : s.seconds !== null ? (s.seconds >= 120 && s.seconds % 60 === 0 ? `${s.seconds / 60} min` : `${n1(s.seconds)} s`) : s.distance !== null ? (s.distance >= 1000 ? `${n1(s.distance / 1000)} km` : `${n1(s.distance)} m`) : '?';
const sameSet = (a, b) => a.reps === b.reps && a.weight === b.weight && a.seconds === b.seconds && a.distance === b.distance;
function setRuns(sets) {
  const out = [];
  for (const s of sets) {
    const last = out.at(-1);
    if (last && sameSet(last[1], s)) last[0]++;
    else out.push([1, s]);
  }
  return out;
}
/** "3×8 @ 60 kg, 1×6 @ 62.5 kg": the same as the command line writes them. */
const setsText = (sets) => setRuns(sets).map(([n, s]) => `${n}×${setAmount(s)}${s.weight !== null ? ` @ ${n1(s.weight)} kg` : ''}`).join(', ');
/** The short way, to log the same again: "3x8@60 6@62.5". */
const setsSpec = (sets) =>
  setRuns(sets)
    .map(([n, s]) => `${n > 1 ? `${n}x` : ''}${s.reps !== null ? s.reps : s.seconds !== null ? `${n1(s.seconds)}s` : s.distance !== null ? `${n1(s.distance)}m` : ''}${s.weight !== null ? `@${n1(s.weight)}` : ''}`)
    .join(' ');
const volumeOf = (sets) => sets.reduce((v, s) => v + (s.reps ?? 0) * (s.weight ?? 0), 0);
const kgText = (n) => `${Math.round(n).toLocaleString('en-GB')} kg`;

function exerciseStats(v) {
  const sum = (pick) => v.week.reduce((s, d) => s + pick(d), 0);
  const days = v.week.filter((d) => d.sessions > 0).length;
  const dayVolume = v.workouts.reduce((s, w) => s + volumeOf(w.sets), 0);
  return h(
    'div',
    { class: 'stats' },
    stat('Sessions', String(sum((d) => d.sessions)), `last 7 days · ${days} day${days === 1 ? '' : 's'} trained`),
    stat('Minutes', String(Math.round(sum((d) => d.minutes))), 'last 7 days'),
    stat('Volume', kgText(sum((d) => d.volume)), 'last 7 days · reps × kg'),
    stat(v.day === today() ? 'Today' : 'This day', v.workouts.length ? `${v.workouts.length} workout${v.workouts.length === 1 ? '' : 's'}` : '—', dayVolume ? `${kgText(dayVolume)} volume` : v.workouts.length ? null : 'no workout logged'),
  );
}

function newWorkoutCard(v, key) {
  let kind = 'strength';
  const seg = h('div', { class: 'seg wrap', role: 'group', 'aria-label': 'Kind of workout' });
  const drawSeg = () => seg.replaceChildren(...WORKOUT_KINDS.map(([k, name]) => h('button', { type: 'button', class: k === kind ? 'on' : '', 'aria-pressed': String(k === kind), onclick: () => { kind = k; drawSeg(); } }, name)));
  drawSeg();
  const name = h('input', { type: 'text', dir: 'auto', placeholder: 'Push day, Legs, 5 km run…', 'aria-label': 'Workout name' });
  const minutes = h('input', { type: 'number', min: 0, step: 5, placeholder: 'minutes', class: 'num-in', 'aria-label': 'Minutes' });
  const at = h('input', { type: 'time', 'aria-label': 'Started at' });
  const add = oneAtATime(async () => {
    if (!name.value.trim()) {
      say('Name the workout', true);
      name.focus();
      return;
    }
    try {
      await api('/exercise/workouts', { method: 'POST', body: { day: key, name: name.value.trim(), kind, minutes: numberOf(minutes), start: at.value ? onDay(key, at.value) : null } });
      say('Workout logged: add its exercises below');
      await render();
    } catch (error) {
      handle(error);
    }
  });
  for (const input of [name, minutes, at]) input.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  return card(
    'Log a workout',
    'Then add each exercise with its sets.',
    h('div', { class: 'form-grid', style: { gap: '10px' } }, seg, name, h('div', { class: 'row' }, minutes, h('span', { class: 'hint' }, 'started'), at, h('button', { class: 'btn primary', style: { marginLeft: 'auto' }, onclick: add }, icon('plus'), 'Add workout'))),
  );
}

/**
 * The date of a workout and which day of the plan it was, to correct. `change()` is what to
 * send, or null when both are as they were. `w` is { day, name, planDayId }.
 */
function workoutDayFields(w, days) {
  const date = h('input', { type: 'date', value: w.day, max: today(), required: true });
  const other = w.planDayId !== null && !days.some((d) => d.id === w.planDayId);
  const plan = h('select', {},
    other ? h('option', { value: 'other' }, `${w.name} (another plan)`) : null,
    days.map((d) => h('option', { value: d.id }, d.name)),
    h('option', { value: '' }, 'Not a plan day'));
  const was = other ? 'other' : String(w.planDayId ?? '');
  plan.value = was;
  return {
    el: h('div', { class: 'row workout-day' }, h('label', { class: 'field' }, h('span', {}, 'Date'), date), h('label', { class: 'field' }, h('span', {}, 'Plan day'), plan)),
    change: () => {
      const body = { ...(date.value !== w.day ? { day: date.value } : {}), ...(plan.value !== was ? { planDayId: plan.value ? Number(plan.value) : null } : {}) };
      return Object.keys(body).length ? body : null;
    },
  };
}

// Stage the change in place. Undo never has to race an in-flight phone sync.
function stageSetRemoval(event, label, id) {
  const button = event.currentTarget;
  const undo = h('button', { class: 'btn sm', type: 'button', onclick: () => {
    staged.replaceWith(button);
    button.focus();
  } }, 'Undo');
  const remove = h('button', { class: 'btn sm danger', type: 'button', onclick: async () => {
    undo.disabled = remove.disabled = true;
    try {
      await api(`/exercise/sets/${id}`, { method: 'DELETE' });
      await render();
    } catch (error) {
      undo.disabled = remove.disabled = false;
      handle(error);
    }
  } }, 'Confirm removal');
  const staged = h('span', { class: 'row staged-set' },
    h('span', {}, label + ' will be removed from this workout and any synced copy.'), undo, remove);
  button.replaceWith(staged);
  undo.focus();
}

function timingButton(w) {
  if (w.source !== 'manual') return null;
  const label = w.start === null || !w.minutes ? 'Add time' : 'Edit time';
  return h('button', { class: 'btn sm', 'aria-label': `${label} for ${w.name}`, onclick: oneAtATime(async () => {
    try {
      workoutTimeDialog(await api('/exercise/workouts/' + w.id));
    } catch (error) { handle(error); }
  }) }, label);
}

function workoutTimeDialog(w, view = null) {
  if (document.querySelector('dialog[open]')) return;
  const finishing = view !== null;
  const now = Date.now();
  const estimate = finishing && w.day === today() && dayKey(w.created) === w.day && w.created <= now;
  const initial = w.start ?? (estimate ? w.created : null);
  const elapsed = estimate && initial !== null ? Math.max(1, Math.round((now - initial) / 60000)) : null;
  const at = h('input', { type: 'time', required: true, value: initial === null ? '' : clock(initial) });
  const minutes = h('input', { type: 'number', required: true, min: 1, max: 1440, step: 'any', inputmode: 'decimal', value: w.minutes || elapsed || '' });
  const timeline = h('input', { type: 'checkbox' });
  const error = h('p', { role: 'alert', class: 'timing-error', hidden: true });
  const preview = h('p', { class: 'hint' });
  const update = () => {
    const end = at.value && minutes.validity.valid ? onDay(w.day, at.value) + minutes.valueAsNumber * 60000 : null;
    preview.textContent = end === null ? 'Enter a start time and duration.' : `Ends at ${clock(end)}${dayKey(end) !== w.day ? ' the next day' : ''}`;
  };
  update();
  const title = finishing ? 'Finish workout' : 'Workout time';
  const submit = h('button', { class: 'btn primary', type: 'submit' }, finishing ? 'Finish and review' : 'Save time');
  const save = oneAtATime(async (event) => {
    event.preventDefault();
    const start = onDay(w.day, at.value);
    if (clock(start) !== at.value) {
      error.hidden = false;
      error.textContent = 'Choose a valid local start time for this day.';
      return;
    }
    submit.disabled = true;
    try {
      await api('/exercise/workouts/' + w.id, { method: 'PATCH', body: {
        start, minutes: minutes.valueAsNumber, addToTimeline: timeline.checked, ...(finishing ? { finished: true } : {}),
      } });
      if (finishing) {
        const key = `workout:${w.day}:${view.day.id}`;
        const state = drafts.get(key);
        if (state) drafts.write(key, { ...state, until: null });
      }
      dialog.close();
      await render();
      if (finishing) document.getElementById('workout-recap')?.focus();
      say(finishing ? 'Workout finished' : 'Workout time saved');
    } catch (err) {
      if (err instanceof SignedOut) return handle(err);
      error.hidden = false;
      error.textContent = err.message;
      submit.disabled = false;
    }
  });
  const unfinished = view?.exercises.filter((x) => x.logged.length < x.state.suggestion.sets) ?? [];
  const progress = finishing ? workoutProgress(view.exercises) : null;
  const dialog = h('dialog', { class: 'task-dialog timing-dialog', 'aria-label': title },
    h('form', { onsubmit: save, oninput: update },
      h('div', {}, h('h2', {}, title), h('p', { class: 'hint' }, w.name, ' · ', longDate(w.day))),
      progress ? h('div', { class: 'finish-progress' },
        h('strong', {}, `${progress.completed} of ${progress.target} planned sets`),
        unfinished.length ? h('details', {}, h('summary', {}, `${progress.remaining} remaining · finish early or keep training`),
          h('ul', {}, unfinished.map((x) => h('li', {}, `${x.state.exercise.name} · ${x.logged.length}/${x.state.suggestion.sets}`)))) : null) : null,
      h('div', { class: 'time-fields' },
        h('label', { class: 'field' }, h('span', {}, 'Start time'), at),
        h('label', { class: 'field' }, h('span', {}, 'Minutes'), minutes)),
      preview,
      estimate && !w.minutes ? h('p', { class: 'hint' }, 'Estimated from the first logged set. Adjust both fields as needed.') : null,
      w.linked ? h('p', { class: 'hint' }, 'The linked timeline entry will move with this workout.')
        : h('label', { class: 'check' }, timeline, 'Add exercise time to the timeline'),
      error,
      h('div', { class: 'capture-actions' }, h('button', { class: 'btn', type: 'button', onclick: () => dialog.close() }, finishing ? 'Keep training' : 'Cancel'), submit)));
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

function workoutCard(w, v) {
  const dayFields = workoutDayFields(w, v.planDays);
  const changeDay = h('button', { type: 'button', class: 'btn sm', 'aria-expanded': 'false', onclick: () => showDay(dayForm.hidden) }, 'Change day');
  const dayForm = h('form', { class: 'workout-day-form', hidden: true, onsubmit: oneAtATime(async (event) => {
    event.preventDefault();
    const body = dayFields.change();
    if (!body) return showDay(false);
    try {
      await api(`/exercise/workouts/${w.id}`, { method: 'PATCH', body });
      say(body.day ? `Moved to ${shortDay(body.day)}` : 'Plan day changed');
      await render();
    } catch (error) {
      handle(error);
    }
  }) }, dayFields.el, h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn primary sm' }, 'Save'), h('button', { type: 'button', class: 'btn sm', onclick: () => showDay(false) }, 'Cancel')));
  const showDay = (open) => {
    dayForm.hidden = !open;
    changeDay.setAttribute('aria-expanded', String(open));
  };
  const del = async () => {
    if (!confirm(`Delete "${w.name}" and its ${w.sets.length} set${w.sets.length === 1 ? '' : 's'}? This also removes the linked gym time and any synced copy on the next sync. Manually logged time stays.`)) return;
    try {
      await api(`/exercise/workouts/${w.id}`, { method: 'DELETE' });
      await render();
    } catch (error) {
      handle(error);
    }
  };
  const names = [...new Set(w.sets.map((s) => s.exercise))];
  const exercises = names.length
    ? h(
        'ul',
        { class: 'list' },
        names.map((name) => {
          const sets = w.sets.filter((s) => s.exercise === name);
          return h(
            'li',
            { class: 'exercise-row' },
            h('div', { class: 'grow' }, h('div', { class: 'text', dir: 'auto' }, name), h('div', { class: 'hint' }, setsText(sets))),
            h(
              'div',
              { class: 'set-pills' },
              sets.map((s) =>
                h('button', {
                  class: 'set-pill',
                  title: 'Remove this set',
                  'aria-label': `Remove set ${s.setNo} of ${name}`,
                  onclick: (event) => stageSetRemoval(event, `${name} set ${s.setNo}`, s.id),
                }, `${setAmount(s)}${s.weight !== null ? ` @ ${n1(s.weight)}` : ''}`),
              ),
            ),
          );
        }),
      )
    : h('p', { class: 'empty' }, 'No exercises yet.');

  const exercise = h('input', { type: 'text', dir: 'auto', placeholder: 'Exercise', list: 'exercise-names', 'aria-label': 'Exercise' });
  const spec = h('input', { type: 'text', placeholder: '3x8@60', class: 'spec-in', 'aria-label': 'Sets, like 3x8@60' });
  const addSets = oneAtATime(async () => {
    if (!exercise.value.trim() || !spec.value.trim()) {
      say('Write the exercise and its sets, like 3x8@60', true);
      return;
    }
    try {
      await api(`/exercise/workouts/${w.id}/sets`, { method: 'POST', body: { exercise: exercise.value.trim(), spec: spec.value } });
      await render();
    } catch (error) {
      handle(error);
    }
  });
  for (const input of [exercise, spec]) input.addEventListener('keydown', (e) => e.key === 'Enter' && addSets());
  const fill = (name) => {
    exercise.value = name;
    const last = v.history.find((x) => x.exercise.toLowerCase() === name.toLowerCase());
    spec.value = last ? setsSpec(last.lastSets) : '';
    spec.focus();
  };
  const meta = [w.start !== null ? clock(w.start) : null, kindName(w.kind), w.minutes !== null ? `${Math.round(w.minutes)} min` : null, w.calories !== null ? kcal(w.calories) : null, volumeOf(w.sets) ? `${kgText(volumeOf(w.sets))} volume` : null].filter(Boolean).join(' · ');
  return h(
    'section',
    { class: 'card' },
    h(
      'header',
      { class: 'workout-head' },
      h('div', {}, h('h2', { dir: 'auto' }, w.name, w.source !== 'manual' ? h('span', { class: 'badge', style: { marginLeft: '8px' } }, `from ${cap(w.source)}`) : null), h('p', {}, meta)),
      h('div', { class: 'row' },
        w.planDayId && w.source === 'manual' && (w.sets.length || w.finished) ? h('a', { class: 'btn soft sm', href: `#health/${w.day}/${w.planDayId}` }, w.finished ? 'View recap' : 'Resume') : null,
        timingButton(w), w.source !== 'band' ? changeDay : null, h('button', { class: 'btn ghost sm danger', onclick: del }, 'Delete')),
    ),
    dayForm,
    w.note ? h('p', { class: 'hint', dir: 'auto', style: { marginBottom: '8px' } }, w.note) : null,
    v.hearts?.[w.id] ? heartLine(v.hearts[w.id]) : null,
    exercises,
    w.finished ? h('p', { class: 'hint' }, 'Reopen this workout from the recap to log more sets.') : [
      h('div', { class: 'add-row workout-add' }, exercise, spec, h('button', { class: 'btn primary', onclick: addSets }, 'Add sets')),
      h('p', { class: 'hint', style: { marginTop: '6px' } }, '3x8@60 is 3 sets of 8 at 60 kg. Also 8/8/6@60, 3x10 (bodyweight), 3x30s, 5km.'),
      v.recent.length ? h('div', { class: 'chips', style: { marginTop: '10px' } }, v.recent.slice(0, 8).map((name) => h('button', { class: 'chip', dir: 'auto', onclick: () => fill(name) }, icon('plus'), name))) : null,
    ],
  );
}

function trainingWeekCard(v) {
  const max = Math.max(...v.week.map((d) => d.minutes), 1);
  return card(
    'Last 7 days',
    'Minutes trained each day.',
    h(
      'div',
      { class: 'cal-week' },
      v.week.map((d) =>
        h(
          'a',
          { class: `cal-day${d.day === v.day ? ' on' : ''}`, href: `#health/${d.day}`, title: d.sessions ? `${shortDay(d.day)}: ${d.sessions} session${d.sessions === 1 ? '' : 's'}, ${Math.round(d.minutes)} min${d.volume ? `, ${kgText(d.volume)} volume` : ''}` : `${shortDay(d.day)}: rest` },
          h('div', { class: 'cal-bar-box' }, h('div', { class: 'cal-bar', style: { height: `${d.minutes ? (d.minutes / max) * 100 : d.sessions ? 8 : 0}%` } })),
          h('span', {}, WEEKDAY_SHORT(d.day)),
        ),
      ),
    ),
  );
}

function recordsCard(v) {
  return card(
    'Exercises',
    'Your best set and the last time, for what you did lately.',
    v.history.length
      ? h(
          'ul',
          { class: 'list' },
          v.history.map((x) =>
            h(
              'li',
              {},
              h('div', { class: 'grow' }, h('div', { class: 'text', dir: 'auto' }, x.exercise), h('div', { class: 'hint' }, `Last ${shortDay(x.lastDay)}: ${setsText(x.lastSets)}`)),
              h('div', { class: 'record' }, x.best ? h('strong', { class: 'num' }, `${n1(x.best.weight)} kg${x.best.reps !== null ? ` × ${x.best.reps}` : ''}`) : h('span', { class: 'hint' }, 'no weights'), x.best ? h('div', { class: 'hint' }, `best · ${shortDay(x.best.day)}`) : null),
            ),
          ),
        )
      : h('p', { class: 'empty' }, 'Log a workout with its sets and your records show up here.'),
  );
}

function importCard() {
  return card(
    'Import from Caliber',
    null,
    h('p', { class: 'hint' }, 'Export your workout data from the Caliber app, save the file on this PC, then ask Claude to import it, or run:'),
    h('pre', { class: 'code' }, 'npm run raqib -- workout import <file> --dry-run'),
    h('p', { class: 'hint' }, 'Importing the same file again adds nothing twice.'),
  );
}

// ------------------------------------------------------------------ training plan
// The plan on the Health page's Exercise tab: today's workout from the plan (weight to use,
// reps to beat, a set at a time), the whole plan against its goals, and progress. Each
// planned exercise has its own page at #exercise/<id>. The engine (progression.ts) decides;
// these only show what it says.

const VERDICT = {
  ADD_WEIGHT: ['Add weight', 'good'],
  HOLD: ['Same weight', 'accent'],
  TOO_HEAVY: ['Too heavy', 'danger'],
};
const GOAL_STATUS = { ahead: ['Ahead', 'good', '▲'], 'on track': ['On track', 'accent', '●'], behind: ['Behind', 'danger', '▼'] };
const wLabel = (w, e) => (e.bodyweight ? (w === 0 ? 'BW' : `${w > 0 ? '+' : '−'}${n1(Math.abs(w))}`) : `${n1(w)} kg${e.perHand ? ' per hand' : e.perSide ? ' per side' : ''}`);
const verdictBadge = (v) => (v ? h('span', { class: `badge ${VERDICT[v.kind][1]}` }, VERDICT[v.kind][0]) : null);
// Without goals there's nothing to be ahead of or behind, which isn't the same as nothing logged.
const statusBadge = (p, logged) => (p ? h('span', { class: `badge ${GOAL_STATUS[p.status][1]}`, title: `Expected now: ${n1(p.expected)} kg` }, `${GOAL_STATUS[p.status][2]} ${GOAL_STATUS[p.status][0]}`) : h('span', { class: 'badge' }, logged ? 'No goal set' : 'Not logged yet'));
const repsText = (reps) => (reps?.length ? reps.join('/') : '—');

// A time chart: lines over days, one y-axis, with a crosshair and tooltip. Series are
// { name, cls, points: [{ day, v }], dashed?, dots? }; `band` is [{ day, lo, hi }];
// `markers` are { day, v, cls, shape, label } drawn on top.
function timeChart({ series, band = [], markers = [], format = (v) => n1(v), label, height = 220, from, to, yFloor = null }) {
  const all = [...series.flatMap((s) => s.points), ...band.flatMap((b) => [{ day: b.day, v: b.lo }, { day: b.day, v: b.hi }]), ...markers];
  const days = all.map((p) => p.day).sort();
  if (days.length < 2) return h('p', { class: 'empty' }, 'Not enough to draw yet.');
  const W = 640, H = height, L = 44, R = 12, T = 12, B = 24;
  const t0 = parseDay(from ?? days[0]), t1 = Math.max(parseDay(to ?? days.at(-1)), t0 + 86_400_000);
  const vs = all.map((p) => p.v).filter((v) => v !== null && Number.isFinite(v));
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (yFloor !== null) lo = Math.min(lo, yFloor);
  const pad = Math.max((hi - lo) * 0.1, 1);
  lo -= pad;
  hi += pad;
  const x = (day) => L + ((parseDay(day) - t0) / (t1 - t0)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [0, 1, 2, 3].map((i) => lo + pad + ((hi - lo - 2 * pad) * i) / 3);
  const inRange = (p) => p.day >= (from ?? days[0]) && p.day <= (to ?? days.at(-1));
  const path = (pts) => pts.filter(inRange).map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
  const months = [];
  for (let d = new Date(t0); d.getTime() <= t1; d.setMonth(d.getMonth() + 1, 1)) {
    const key = dayKey(new Date(d.getFullYear(), d.getMonth(), 1).getTime());
    if (parseDay(key) >= t0) months.push(key);
  }
  const every = Math.max(1, Math.ceil(months.length / 7));
  const bandIn = band.filter(inRange);
  const cross = svg('line', { class: 'crosshair', y1: T, y2: H - B, x1: 0, x2: 0, visibility: 'hidden' });
  const chart = svg(
    'svg',
    { class: 'time-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label },
    ticks.map((v) => [svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'grid-line' }), svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' }, format(v))]),
    months.filter((_, i) => i % every === 0).map((m) => svg('text', { x: x(m), y: H - 6, 'text-anchor': 'middle', class: 'axis-text' }, new Date(parseDay(m)).toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }))),
    bandIn.length > 1
      ? svg('path', { class: 'band', d: `${bandIn.map((b, i) => `${i ? 'L' : 'M'}${x(b.day)},${y(b.hi)}`).join('')}${[...bandIn].reverse().map((b) => `L${x(b.day)},${y(b.lo)}`).join('')}Z` })
      : null,
    series.map((s) => svg('path', { d: path(s.points), class: `series ${s.cls}${s.dashed ? ' dashed' : ''}` })),
    series.filter((s) => s.dots).map((s) => s.points.filter(inRange).map((p) => svg('circle', { cx: x(p.day), cy: y(p.v), r: 4, class: `dot ${s.cls}${p.faded ? ' faded' : ''}` }))),
    markers.filter(inRange).map((m) =>
      m.shape === 'diamond'
        ? svg('path', { d: `M${x(m.day)},${y(m.v) - 6}l6,6l-6,6l-6,-6z`, class: `marker ${m.cls}` })
        : svg('rect', { x: x(m.day) - 5, y: y(m.v) - 5, width: 10, height: 10, rx: 2, class: `marker ${m.cls}` }),
    ),
    cross,
  );
  // Hover: the nearest day with anything on it.
  const hoverDays = [...new Set(all.filter(inRange).map((p) => p.day))].sort();
  chart.addEventListener('mousemove', (event) => {
    const box = chart.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    let best = hoverDays[0];
    for (const d of hoverDays) if (Math.abs(x(d) - px) < Math.abs(x(best) - px)) best = d;
    cross.setAttribute('x1', x(best));
    cross.setAttribute('x2', x(best));
    cross.setAttribute('visibility', 'visible');
    const near = (pts) => {
      const before = pts.filter((p) => p.day <= best).at(-1);
      return before && before.day === best ? before : null;
    };
    const lines = [
      ...series.map((s) => {
        const p = near(s.points);
        return p ? `${s.name}: ${format(p.v)}${p.note ? ` · ${p.note}` : ''}` : null;
      }),
      ...(bandIn.find((b) => b.day === best) ? [`Middle half: ${format(bandIn.find((b) => b.day === best).lo)}–${format(bandIn.find((b) => b.day === best).hi)}`] : []),
      ...markers.filter((m) => m.day === best).map((m) => m.label),
    ];
    showTip(event, { heading: shortDay(best), lines });
  });
  chart.addEventListener('mouseleave', () => {
    cross.setAttribute('visibility', 'hidden');
    hideTip();
  });
  return chart;
}

function chartLegend(items) {
  return h('div', { class: 'chart-legend' }, items.map(([cls, name]) => h('span', {}, h('i', { class: `key ${cls}` }), name)));
}

/** A tiny aim-vs-actual line for a plan row; only what was lifted while it has no goals. */
function sparkline(e) {
  const pts = e.recent;
  const goals = e.exercise.goals;
  if (!goals.length && !pts.length) return null;
  const W = 120, H = 30, P = 3;
  const days = [...pts.map((p) => p.day), ...goals.map((g) => g.day)].sort();
  const t0 = parseDay(days[0]), t1 = parseDay(days.at(-1));
  const vs = [...pts.map((p) => p.weight), ...goals.map((g) => g.weight)];
  const top = Math.max(...vs), bottom = Math.min(...vs);
  // The same weight throughout runs along the middle.
  const flat = top === bottom ? 1 : 0;
  const lo = bottom - flat, hi = top + flat;
  const x = (d) => P + ((parseDay(d) - t0) / Math.max(1, t1 - t0)) * (W - 2 * P);
  const y = (v) => P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P);
  const line = (list, f) => list.map((p, i) => `${i ? 'L' : 'M'}${x(p.day).toFixed(1)},${y(f(p)).toFixed(1)}`).join('');
  return svg(
    'svg',
    { class: 'spark', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': `${e.exercise.name}: ${goals.length ? 'aim against actual' : 'working weight, no goals set'}` },
    goals.length ? svg('path', { d: line(goals, (g) => g.weight), class: 'series aim dashed' }) : null,
    pts.length ? svg('path', { d: line(pts, (p) => p.weight), class: 'series actual' }) : null,
    pts.length ? svg('circle', { cx: x(pts.at(-1).day), cy: y(pts.at(-1).weight), r: 2.5, class: 'dot actual' }) : null,
  );
}

let exerciseView = (() => {
  try {
    return localStorage.getItem('raqib.exerciseView') || 'today';
  } catch {
    return 'today';
  }
})();
let trainingDay = null;

// Replace the current entry so Back still returns to the page that opened
// Health. Leaving the workout clears the deep link before the next render.
function syncHealthRoute() {
  const hash = healthRoute(location.hash, today(), trainingDay, healthTab === 'exercise' && exerciseView === 'today');
  if (hash !== location.hash) history.replaceState(null, '', hash);
}

function exerciseViewTabs() {
  const views = [['today', "Today's workout"], ['plan', 'Plan'], ['plans', 'All plans'], ['progress', 'Progress'], ['strength', 'Strength'], ['heart', 'Heart & calories'], ['log', 'Log']];
  const choose = (view) => {
    exerciseView = view;
    syncHealthRoute();
    try {
      localStorage.setItem('raqib.exerciseView', view);
    } catch {}
    render();
  };
  const primary = ['today', 'progress', 'log'];
  const other = views.filter(([id]) => !primary.includes(id));
  const more = h('select', { 'aria-label': 'More exercise views', onchange: (event) => choose(event.target.value) },
    h('option', { value: '', disabled: true }, 'More'), other.map(([id, name]) => h('option', { value: id }, name)));
  const selected = other.find(([id]) => id === exerciseView);
  more.value = selected?.[0] ?? '';
  return h('div', { class: 'exercise-nav' },
    h('div', { class: 'seg', role: 'tablist', 'aria-label': 'Exercise view' },
      views.map(([id, name]) => h('button', {
        type: 'button', role: 'tab', class: [id === exerciseView ? 'on' : '', primary.includes(id) ? '' : 'secondary-view'].join(' '),
        'aria-selected': String(id === exerciseView), onclick: () => choose(id),
      }, id === 'today' ? [h('span', { class: 'wide-label' }, name), h('span', { class: 'short-label' }, 'Workout')] : name))),
    h('label', { class: `exercise-more${selected ? ' on' : ''}` }, 'More ▾', more),
    selected ? h('h2', { class: 'exercise-current' }, selected[1]) : null);
}

// ---- today's workout

function stepper(value, { min = 0, max = 100, label, onChange }) {
  let current = value;
  const out = h('output', { class: 'num stepper-value', 'aria-live': 'polite' }, String(current));
  const set = (v) => {
    current = Math.max(min, Math.min(max, v));
    out.textContent = String(current);
    onChange?.(current);
  };
  const el = h(
    'div',
    { class: 'stepper', role: 'group', 'aria-label': label },
    h('button', { type: 'button', class: 'btn icon sm', 'aria-label': 'One fewer', onclick: () => set(current - 1) }, '−'),
    out,
    h('button', { type: 'button', class: 'btn icon sm', 'aria-label': 'One more', onclick: () => set(current + 1) }, '+'),
  );
  return { el, get: () => current, set };
}

function todayExerciseCard(x, v, afterSave) {
  const s = x.state;
  const e = s.exercise;
  const sug = s.suggestion;
  const setIndex = x.logged.length;
  const lastLogged = x.logged.at(-1);
  const draft = setDraft(drafts, v.date, v.day.id, e.id, x.logged);
  const weight = h('input', {
    type: 'number', min: 0, max: 1000, required: true, step: e.step, inputmode: 'decimal', class: 'num-in weight-in',
    value: draft.initial?.weight ?? (lastLogged ? (lastLogged.weight ?? 0) : sug.weight), 'aria-label': `Weight for ${e.name}${e.perHand ? ', per hand' : e.perSide ? ', per side' : ''}`,
  });
  const beatHere = sug.beat?.[setIndex];
  const reps = stepper(draft.initial?.reps ?? beatHere ?? lastLogged?.reps ?? e.repMin, {
    label: `Reps for ${e.name}, set ${setIndex + 1}`, onChange: (n) => draft.edit(weight.value, n),
  });
  weight.addEventListener('input', () => draft.edit(weight.value, reps.get()));
  const log = oneAtATime(async () => {
    if (weight.value === '' || weight.validity.rangeUnderflow || weight.validity.rangeOverflow) {
      weight.focus();
      weight.reportValidity();
      return;
    }
    try {
      const requestId = draft.submit(weight.value, reps.get());
      const r = await api('/training/sets', { method: 'POST', body: {
        date: v.date, exerciseId: e.id, weight: weight.valueAsNumber, reps: reps.get(), requestId, expectedSets: setIndex,
      } });
      draft.saved(requestId);
      if (!weight.isConnected) return;
      trainingDay = { date: v.date, id: v.day.id };
      syncHealthRoute();
      afterSave?.(r);
      if (r.replayed) say('Already saved. Workout refreshed.');
      else if (r.now && (r.now.kind === 'TOO_HEAVY' || r.logged.length >= sug.sets)) say(`${e.name}: ${r.now.message}`);
      else say(`Set ${setIndex + 1} saved`);
      await render();
      const next = afterSave ? document.getElementById('workout-focus') : document.getElementById(`log-set-${e.id}`);
      if (next) {
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: afterSave ? 'start' : 'nearest' });
      }
    } catch (error) {
      handle(error);
    }
  });
  const done = setIndex >= sug.sets;
  const logLabel = done ? 'Log extra set' : `Log set ${setIndex + 1} of ${sug.sets}`;
  const formReset = h('input', { type: 'checkbox', checked: x.formReset, disabled: !x.logged.length });
  formReset.addEventListener('change', () => act(() => api('/training/logs', { method: 'PUT', body: { date: v.date, exerciseId: e.id, formReset: formReset.checked } })));
  const target = `${Math.min(setIndex, sug.sets)} of ${sug.sets} sets`;
  return h(
    'section',
    { class: `card plan-ex${done ? ' done' : ''}` },
    h(
      'header',
      {},
      h('div', {}, h('h2', {}, h('span', { class: 'pos' }, `${e.position}.`), ' ', h('a', { href: `#exercise/${e.id}` }, e.name)),
        h('div', { class: 'row tags' },
          h('span', { class: 'badge' }, target),
          sug.sets !== e.sets ? h('span', { class: 'badge' }, `Base plan · ${e.sets} sets`) : null,
          e.laterSlot ? h('span', { class: 'badge dawn', title: `A muscle it trains was already worked this session, so the target is lowered: add weight at ${sug.threshold} total reps, no set under ${sug.lowestOk}.` }, 'Later slot · target lowered') : null,
          e.perHand ? h('span', { class: 'badge' }, 'Per hand') : null,
          e.perSide ? h('span', { class: 'badge' }, 'Per side') : null,
          e.bodyweight ? h('span', { class: 'badge' }, 'Weight = added load') : null,
        )),
      h('div', { class: 'suggest' }, h('div', { class: 'big num' }, s.suggestedLabel), h('div', { class: 'hint' }, `${sug.sets} × ${e.repMin}–${e.repMax}${sug.setsReason ? ` · ${sug.setsReason}` : ''}`), h('div', { class: 'hint' }, sug.beat ? `Beat ${repsText(sug.beat)}` : sug.verdict ? 'New weight: aim for the bottom of the range' : 'Starting weight from the plan')),
    ),
    sug.verdict && sug.last
      ? h('p', { class: 'hint' }, `Last time (${shortDay(sug.last.day)}): ${wLabel(sug.last.weight, e)} × ${repsText(sug.last.reps)} → `, h('b', {}, sug.verdict.message), s.comparedWith === 'history' ? ' (from imported history)' : '')
      : null,
    e.note ? h('details', { class: 'exercise-note' }, h('summary', {}, 'Exercise notes'), h('p', { class: 'hint' }, e.note)) : null,
    x.logged.length
      ? h('div', { class: 'row logged' },
          x.logged.map((l, i) =>
            h('span', { class: 'chip static' }, `${i + 1}: ${l.reps ?? '?'} @ ${wLabel(l.weight ?? 0, e)}`,
              h('button', { class: 'chip-x', 'aria-label': `Remove set ${i + 1}`, onclick: (event) => stageSetRemoval(event, `${e.name} set ${i + 1}`, l.id) }, '×'))),
          x.now
            ? h('span', { class: 'verdict' },
                x.now.kind === 'TOO_HEAVY' || done ? [verdictBadge(x.now), ' ', x.now.message] : 'So far',
                x.now.kind !== 'TOO_HEAVY' ? ` · ${x.now.total} of ${x.now.threshold} reps to add weight` : '')
            : null)
      : null,
    h('div', { class: 'row log-row' },
      h('label', { class: 'field' }, h('span', {}, e.bodyweight ? 'Added kg' : e.perHand ? 'kg per hand' : e.perSide ? 'kg per side' : 'kg'), weight),
      h('div', { class: 'field' }, h('span', {}, `Reps, set ${setIndex + 1}${done ? ' (extra)' : ''}`), reps.el),
      h('button', { id: `log-set-${e.id}`, class: `btn ${done ? '' : 'primary'} big`, onclick: log, 'aria-label': `${logLabel} for ${e.name}` }, logLabel),
      h('label', { class: 'check', title: 'You lowered the weight on purpose because form broke: not counted as a regression.' }, formReset, ' Form reset'),
    ),
    s.flags.length ? h('div', { class: 'callout', style: { marginTop: '10px' } }, s.flags.map((f) => h('div', {}, f.message))) : null,
  );
}

function restCountdown(state, save) {
  const clock = h('strong', { class: 'num', role: 'timer', 'aria-label': 'Rest remaining' });
  const label = h('span', { role: 'status' }, 'Rest');
  const stop = h('button', { class: 'btn sm', onclick: () => {
    state.until = null;
    save();
    row.remove();
  } }, 'End rest');
  const extend = h('button', { class: 'btn sm', 'aria-label': 'Add 30 seconds', onclick: () => {
    state.until = Math.max(Date.now(), state.until) + 30000;
    save();
    tick();
  } }, '+30s');
  const row = h('div', { class: 'row rest-clock' }, label, clock, extend, stop);
  let timer;
  const tick = () => {
    clearTimeout(timer);
    const left = restLeft(state.until, Date.now());
    const status = left ? 'Rest' : 'Rest complete';
    if (status !== label.textContent) label.textContent = status;
    clock.textContent = left ? `${Math.floor(left / 60)}:${pad(left % 60)}` : '';
    stop.textContent = left ? 'End rest' : 'Dismiss';
    if (left) timer = setTimeout(() => { if (row.isConnected) tick(); }, 500);
  };
  tick();
  return row;
}

function workoutRecap(v) {
  const w = v.workout;
  const { completed, target, remaining } = workoutProgress(v.exercises);
  const logged = v.exercises.filter((x) => x.logged.length);
  const actual = logged.reduce((sum, x) => sum + x.logged.length, 0);
  const unfinished = v.exercises.filter((x) => x.logged.length < x.state.suggestion.sets);
  const reopen = oneAtATime(async () => {
    try {
      await api('/exercise/workouts/' + w.id, { method: 'PATCH', body: { finished: false } });
      await render();
      say('Workout reopened. Your sets and times are saved.');
    } catch (error) { handle(error); }
  });
  const row = (x) => {
    const e = x.state.exercise;
    const summary = x.recap;
    const previous = summary?.previous;
    const line = (s) => `${wLabel(s.weight, e)} × ${repsText(s.reps)}`;
    return h('li', {},
      h('div', { class: 'row' }, h('a', { class: 'grow', href: `#exercise/${e.id}/${w.id}` }, e.name),
        h('span', { class: 'badge' }, `${x.logged.length}/${x.state.suggestion.sets} sets`)),
      summary ? [
        h('div', { class: 'row' }, h('strong', { class: 'num' }, line(summary.current)),
          previous ? h('span', { class: 'badge accent' }, sessionChange(summary.current, previous)) : null),
        previous ? h('div', { class: 'hint' }, 'Previous · ', h('a', { href: `#exercise/${e.id}/${previous.workoutId}` }, shortDay(previous.day)), ' · ', line(previous))
          : h('div', { class: 'hint' }, 'First comparable session'),
        h('div', { class: 'next-target' }, `Next · ${wLabel(summary.next.weight, e)} × ${summary.next.sets} sets`),
        h('div', { class: 'hint' }, summary.next.reason),
      ] : h('div', { class: 'hint' }, 'No comparable working set. Review the logged sets in Log.'));
  };
  return h('section', { class: 'card workout-recap', id: 'workout-recap', tabindex: -1, 'aria-label': 'Workout recap' },
    h('header', {}, h('div', {}, h('h2', {}, 'Workout recap'), h('div', { class: 'hint' }, w.name, ' · ', span(w.start, w.start + w.minutes * 60000), ' · ', duration(w.minutes * 60000))),
      h('div', { class: 'row' }, timingButton(w), h('button', { class: 'btn soft sm', onclick: reopen }, 'Reopen workout'))),
    h('strong', {}, `${completed} of ${target} planned sets`, actual > completed ? ` · ${actual - completed} extra` : ''),
    remaining ? h('details', { class: 'finish-progress' }, h('summary', {}, `${remaining} sets left out`),
      h('ul', {}, unfinished.map((x) => h('li', {}, `${x.state.exercise.name} · ${x.logged.length}/${x.state.suggestion.sets}`)))) : null,
    h('p', { class: 'hint' }, 'Working sets at the heaviest weight for each exercise. Select a date to review the earlier session.'),
    h('ul', { class: 'recap-lifts' }, logged.map(row)));
}

function workoutPanel(v) {
  if (v.workout?.finished) return workoutRecap(v);
  if (!v.exercises.length) return h('p', { class: 'empty' }, 'No exercises on this day of the plan.');
  const key = `workout:${v.date}:${v.day.id}`;
  const state = drafts.get(key) ?? {};
  const save = () => drafts.write(key, state);
  const change = async (patch) => {
    Object.assign(state, patch);
    save();
    await render();
    const panel = document.getElementById('workout-focus');
    panel?.focus({ preventScroll: true });
    panel?.scrollIntoView({ block: 'start' });
  };
  const toggle = h('button', { class: 'btn sm soft', 'aria-pressed': String(!!state.focused), onclick: () => change({ focused: !state.focused, until: null }) },
    state.focused ? 'Show all exercises' : 'Focus mode');
  const finish = v.workout?.source === 'manual' && v.exercises.some((x) => x.logged.length)
    ? h('button', { class: 'btn sm primary', onclick: () => workoutTimeDialog(v.workout, v) }, 'Finish workout') : null;
  const tools = h('div', { class: 'row workout-tools' }, toggle, finish);
  if (!state.focused) {
    return [tools, h('div', { class: 'stack' }, v.exercises.map((x) => todayExerciseCard(x, v)))];
  }

  const { current, next, deferred } = workoutFocus(v.exercises, state);
  const active = current?.state.exercise;
  const canRest = v.date === today();
  if (canRest) {
    const timer = h('input', { type: 'checkbox', checked: state.rest !== false, onchange: () => {
      state.rest = timer.checked;
      state.until = null;
      save();
      render();
    } });
    tools.insertBefore(h('label', { class: 'check' }, timer, 'Rest timer'), finish);
  }
  const select = (id) => change({ active: id, skipped: deferred.filter((n) => n !== id) });
  const skip = () => change({ active: next?.state.exercise.id, skipped: [...deferred, active.id], until: null });
  const afterSave = (result) => {
    const complete = result.logged.length >= current.state.suggestion.sets;
    state.active = complete ? next?.state.exercise.id : active.id;
    state.skipped = deferred;
    state.until = canRest && state.rest !== false && !result.replayed && state.active && current.restSeconds
      ? Date.now() + current.restSeconds * 1000 : null;
    state.restSet = result.logged.at(-1)?.id;
    save();
  };
  const rest = canRest && state.until && v.exercises.some((x) => x.logged.some((s) => s.id === state.restSet));
  const queue = v.exercises.filter((x) => x !== current).map((x) => {
    const e = x.state.exercise;
    const skipped = deferred.includes(e.id);
    const done = x.logged.length >= x.state.suggestion.sets;
    return h('button', { class: `exercise-jump${done ? ' complete' : ''}`, onclick: () => select(e.id) },
      h('span', {}, h('span', { class: 'pos' }, e.position + '. '), e.name),
      h('span', { class: 'num' }, `${x.logged.length}/${x.state.suggestion.sets}`),
      h('span', { class: 'jump-action' }, skipped ? 'Resume' : done ? 'Review' : x === next ? 'Next' : 'Open'));
  });
  return [tools, h('section', { id: 'workout-focus', tabindex: -1, 'aria-label': 'Focused workout' },
    rest ? restCountdown(state, save) : null,
    current ? todayExerciseCard(current, v, afterSave) : h('div', { class: 'callout' },
      deferred.length ? 'Only skipped exercises remain. Choose Resume to continue.' : 'All planned sets complete. Choose an exercise to review or add a set.'),
    current ? h('div', { class: 'row workout-up-next' },
      h('span', { class: 'hint' }, next ? `Next · ${next.state.exercise.name}` : deferred.length ? 'Skipped exercises below' : 'Last exercise'),
      current.logged.length < current.state.suggestion.sets ? h('button', { class: 'btn sm', onclick: skip }, 'Skip for now') : null) : null,
    queue.length ? h('div', { class: 'exercise-queue' }, queue) : null)];
}

async function trainingToday(key) {
  const selected = trainingDay?.date === key ? trainingDay.id : null;
  let v;
  try {
    v = await api(`/training/today?date=${key}${selected ? `&day=${selected}` : ''}`);
  } catch (error) {
    if (!selected || error.status !== 404) throw error;
    return card('This plan day is no longer available', null,
      h('button', { class: 'btn', onclick: () => {
        trainingDay = null;
        syncHealthRoute();
        render();
      } }, 'Open the suggested workout'));
  }
  const choose = (id) => {
    trainingDay = { date: key, id };
    syncHealthRoute();
    render();
  };
  const days = h(
    'div',
    { class: 'seg plan-day-tabs', role: 'tablist', 'aria-label': 'Plan day' },
    v.days.map((d) =>
      h('button', {
        type: 'button', role: 'tab', class: d.id === v.day.id ? 'on' : '', 'aria-selected': String(d.id === v.day.id),
        onclick: () => choose(d.id),
      }, d.name, d.id === v.next ? ' ·' : ''),
    ),
  );
  const picker = h('select', { class: 'plan-day-picker', 'aria-label': 'Plan day', onchange: (event) => choose(Number(event.target.value)) },
    v.days.map((d) => h('option', { value: d.id }, d.name, d.id === v.next ? ' · Next' : '')));
  picker.value = v.day.id;
  const { completed, target, remaining } = workoutProgress(v.exercises);
  return [
    h('div', { class: 'training-head' },
      h('div', { class: 'row' }, days, picker,
        target ? h('div', { class: 'set-progress' },
          h('strong', {}, `${completed} of ${target} sets`),
          h('span', { class: 'hint' }, remaining ? `${remaining} remaining` : 'Target reached'),
          h('progress', { max: target, value: completed, 'aria-label': 'Planned sets completed' })) : null),
      v.day.note ? h('p', { class: 'hint' }, v.day.note) : null),
    workoutPanel(v),
  ];
}

// ---- the plan

async function trainingPlan() {
  const v = await api('/training/plan');
  const byDay = v.days.map((d) => [d, v.exercises.filter((e) => e.exercise.dayId === d.id)]);
  const counted = v.exercises.filter((e) => e.progress);
  const onTrack = counted.filter((e) => e.progress.status !== 'behind').length;
  return [
    h('div', { class: 'stats' },
      stat('On track', counted.length ? pct(onTrack / counted.length) : '—', `${onTrack} of ${counted.length} exercises`),
      stat('Next checkpoint', (() => {
        const next = v.checkpoints.find((c) => c.day > v.today);
        return next ? next.label : '—';
      })(), (() => {
        const next = v.checkpoints.find((c) => c.day > v.today);
        return next ? `${daysFrom(v.today, next.day)} days, ${shortDay(next.day)}` : null;
      })()),
      stat('Flags', String(v.exercises.filter((e) => e.flags.length).length), 'stalled, regressed, or weight left on the table'),
    ),
    byDay.map(([d, list]) =>
      card(d.name, d.note,
        h('div', { class: 'table-wrap' }, h('table', { class: 'plan-table training-table' },
          h('thead', {}, h('tr', {}, ['Exercise', 'Now', 'Next goal', 'Of goal', 'Status', 'Aim vs actual'].map((t) => h('th', {}, t)))),
          h('tbody', {}, list.map((e) => {
            const p = e.progress;
            return h('tr', {},
              h('td', {}, h('a', { href: `#exercise/${e.exercise.id}` }, e.exercise.name), e.flags.length ? h('div', { class: 'hint flag-line' }, e.flags.map((f) => f.kind).join(' · ')) : null),
              h('td', { class: 'num' }, e.currentLabel ?? '—'),
              h('td', { class: 'num' }, p ? `${wLabel(p.goal.weight, e.exercise)} by ${shortDay(p.goal.day)}` : e.currentLabel && !e.exercise.goals.length ? h('a', { href: `#exercise/${e.exercise.id}` }, 'Set a goal') : '—'),
              h('td', {}, p ? h('div', { class: 'row', style: { flexWrap: 'nowrap' } }, progressBar(p.ratio, 'var(--chart-actual)', 'Of the goal', 'mini'), h('span', { class: 'num' }, e.exercise.bodyweight && p.goal.weight === 0 ? '—' : pct(p.ratio))) : '—'),
              h('td', {}, statusBadge(p, e.currentLabel !== null)),
              h('td', {}, sparkline(e)),
            );
          })),
        )),
        h('div', { class: 'row', style: { marginTop: '10px' } }, chartLegend([['actual', 'Your working weight'], ['aim dashed', 'Plan']])),
      ),
    ),
    addExerciseCard(v),
  ];
}

// ---- all plans (the phone's, read only) with their weekly sets per muscle

let plansPick = (() => {
  try {
    return localStorage.getItem('raqib.plansPick');
  } catch {
    return null;
  }
})();

const MUSCLE_VERDICT = { low: ['dawn', 'Low'], ok: ['good', 'In range'], high: ['dawn', 'A lot'], once: ['accent', 'Once a week'] };
const timesAWeek = (n) => (n === 1 ? 'once a week' : n === 2 ? 'twice a week' : `${n}× a week`);

function muscleCard(load) {
  const trained = load.muscles.filter((m) => m.total > 0);
  const scale = Math.max(20, ...trained.map((m) => m.total));
  const missing = load.muscles.filter((m) => m.total === 0).map((m) => m.muscle);
  return card('Weekly sets per muscle', 'Helper sets count as half',
    h('div', { class: 'table-wrap' }, h('table', { class: 'plan-table muscle-table' },
      h('thead', {}, h('tr', {}, ['Muscle', 'Days', 'Sets', '', 'From', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, trained.map((m) => {
        const v = m.verdict;
        const byDay = new Map();
        for (const c of m.from) byDay.set(c.day, [...(byDay.get(c.day) ?? []), `${c.exercise} ${c.sets}${c.main ? '' : ' (½)'}`]);
        return h('tr', {},
          h('td', {}, h('strong', {}, m.muscle)),
          h('td', { class: 'num' }, m.days ? timesAWeek(m.days) : m.helperDays ? `helper, ${timesAWeek(m.helperDays)}` : '—'),
          h('td', { class: 'num' }, h('strong', {}, n1(m.total)), m.indirect ? h('div', { class: 'hint' }, `${m.direct} direct + ${m.indirect} helping`) : null),
          h('td', {}, h('div', { class: 'ms-bar', 'aria-hidden': 'true' },
            h('span', { class: 'ms-direct', style: { width: `${(m.direct / scale) * 100}%` } }),
            h('span', { class: 'ms-help', style: { width: `${(m.indirect / 2 / scale) * 100}%` } }))),
          h('td', { class: 'hint ms-from' }, [...byDay].map(([d, list]) => h('div', {}, h('b', {}, d), ' ', list.join(' · ')))),
          h('td', {}, v ? h('span', { class: `badge ${MUSCLE_VERDICT[v][0]}` }, MUSCLE_VERDICT[v][1]) : null),
        );
      })),
    )),
    h('p', { class: 'hint', style: { marginTop: '10px' } }, 'One pass through the days counts as a week. Sets count in full for the main muscle and as half for muscles that help (bench press: chest, with triceps helping). A rough growth range is about 10–20 sets over 2 days a week.'),
    missing.length ? h('p', { class: 'hint' }, `Not trained: ${missing.join(' · ')}`) : null,
    load.unknown.length ? h('p', { class: 'hint' }, `Not counted (name not recognised): ${load.unknown.map((u) => `${u.exercise} (${u.day})`).join(' · ')}`) : null,
  );
}

async function trainingPlans() {
  const pc = await api('/training/plans?source=pc');
  const local = pc.plans[0];
  const message = h('span', { class: 'hint', role: 'status' }, pc.error ?? '');
  const retry = h('button', { type: 'button', class: 'btn soft sm', hidden: true, onclick: () => loadPhone() }, 'Retry');
  const choices = h('div', { class: 'chips plan-choices', role: 'group', 'aria-label': 'Choose a plan' });
  const content = h('div', {}, planSummary(local));
  const page = h('div', {}, h('div', { class: 'row plan-source' }, message, retry), choices, content);
  let keepLocal = false;
  const select = (plan, button) => {
    for (const chip of choices.children) {
      chip.classList.toggle('on', chip === button);
      chip.setAttribute('aria-pressed', String(chip === button));
    }
    content.replaceChildren(planSummary(plan));
    if (plan !== local) {
      plansPick = plan.name;
      remember('raqib.plansPick', plan.name);
    }
  };
  const add = (plan) => {
    const button = h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', onclick: () => {
      keepLocal = plan === local;
      select(plan, button);
    } }, plan === local ? 'This PC' : plan.name, plan !== local && plan.active ? h('span', { class: 'badge accent' }, 'Active') : null);
    choices.append(button);
    return button;
  };
  const pcButton = add(local);
  pcButton.classList.add('on');
  pcButton.setAttribute('aria-pressed', 'true');
  // Don't replace a plan someone has started reading or interacting with.
  const stay = () => { keepLocal = true; };
  for (const event of ['pointerdown', 'wheel', 'focusin']) content.addEventListener(event, stay, { passive: true });
  async function loadPhone() {
    retry.hidden = true;
    message.textContent = 'Showing this PC’s plan while the gym app responds…';
    try {
      const v = await api('/training/plans');
      if (!page.isConnected) return;
      if (v.source === 'phone' && v.plans.length) {
        const preferred = v.plans.find((p) => p.name === plansPick) ?? v.plans.find((p) => p.active) ?? v.plans[0];
        for (const p of v.plans) {
          const button = add(p);
          if (!keepLocal && p === preferred) select(p, button);
        }
        message.textContent = 'Choose a plan to compare weekly sets. Edit gym app plans on your phone.';
        return;
      }
      message.textContent = v.error ?? 'Only this PC’s plan is available.';
      retry.hidden = !v.phoneAvailable;
    } catch (error) {
      if (!page.isConnected) return;
      if (error instanceof SignedOut) return handle(error);
      message.textContent = 'Couldn’t refresh gym plans. This PC’s plan is still available.';
      retry.hidden = false;
    }
  }
  if (pc.phoneAvailable) void loadPhone();
  else if (!pc.error) message.textContent = 'Showing this PC’s plan.';
  return page;
}

function planSummary(plan) {
  const sets = plan.days.reduce((n, d) => n + d.exercises.reduce((k, e) => k + e.sets, 0), 0);
  return h('div', {},
    h('div', { class: 'stats' },
      stat('Days a week', String(plan.days.length), plan.days.map((d) => d.name).join(' · ')),
      stat('Sets a week', String(sets), plan.days.map((d) => d.exercises.reduce((k, e) => k + e.sets, 0)).join(' + ')),
      stat('Muscles worked', String(plan.load.muscles.filter((m) => m.total > 0).length), `of ${plan.load.muscles.length}`),
    ),
    plan.note ? h('p', { class: 'hint', style: { margin: '0 0 12px' } }, plan.note) : null,
    muscleCard(plan.load),
    h('div', { class: 'plan-days' }, plan.days.map((d) =>
      card(d.name, d.note,
        d.exercises.length
          ? h('table', { class: 'plan-table' },
            h('thead', {}, h('tr', {}, ['Exercise', 'Sets × reps'].map((t) => h('th', {}, t)))),
            h('tbody', {}, d.exercises.map((e) => h('tr', {}, h('td', {}, e.name, e.note ? h('div', { class: 'hint' }, e.note) : null), h('td', { class: 'num' }, `${e.sets} × ${e.repMin}–${e.repMax}`)))))
          : h('p', { class: 'empty' }, 'No exercises yet.')))),
  );
}

function addExerciseCard(v) {
  const name = h('input', { type: 'text', placeholder: 'Exercise name', 'aria-label': 'Exercise name' });
  const day = h('select', { 'aria-label': 'Plan day' }, v.days.map((d) => h('option', { value: d.id }, d.name)));
  const num = (label, value, step = 1) => h('label', { class: 'field' }, h('span', {}, label), h('input', { type: 'number', value, step, min: 0, class: 'num-in' }));
  const sets = num('Sets', 3), lo = num('Reps from', 8), hi = num('to', 12), step = num('Step kg', 2.5, 0.5);
  const later = h('input', { type: 'checkbox' });
  const read = (f) => Number(f.querySelector('input').value);
  const add = oneAtATime(async () => {
    if (!name.value.trim()) return say('Name the exercise', true);
    try {
      await api('/training/exercises', { method: 'POST', body: { name: name.value.trim(), dayId: Number(day.value), sets: read(sets), repMin: read(lo), repMax: read(hi), step: read(step), laterSlot: later.checked } });
      say('Added to the plan: set its goals on its page');
      await render();
    } catch (error) {
      handle(error);
    }
  });
  return card('Add an exercise', 'Goals per checkpoint are set on its page.',
    h('div', { class: 'row', style: { alignItems: 'flex-end' } }, h('label', { class: 'field' }, h('span', {}, 'Name'), name), h('label', { class: 'field' }, h('span', {}, 'Day'), day), sets, lo, hi, step,
      h('label', { class: 'check' }, later, ' Later slot'), h('button', { class: 'btn primary', onclick: add }, 'Add')));
}

// ---- progress

function weeksChart(weeks) {
  const W = 640, H = 150, L = 28, R = 8, T = 10, B = 22;
  const max = Math.max(4, ...weeks.map((w) => w.sessions));
  const bw = (W - L - R) / weeks.length;
  const y = (v) => T + (1 - v / max) * (H - T - B);
  return svg('svg', { class: 'time-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': 'Strength sessions a week' },
    [0, 3, max].map((v) => [svg('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: v === 3 ? 'grid-line goal-line' : 'grid-line' }), svg('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' }, String(v))]),
    weeks.map((w, i) => {
      const x = L + i * bw + 1;
      const bar = svg('rect', { x, width: Math.max(1, bw - 2), y: y(w.sessions), height: Math.max(0, y(0) - y(w.sessions)), rx: Math.min(3, bw / 3), class: `wbar${w.recent ? ' recent' : ''}${w.low ? ' low' : ''}` });
      const hit = svg('rect', { x: L + i * bw, width: bw, y: T, height: H - T - B, class: 'hit' });
      hit.addEventListener('mousemove', (event) => showTip(event, { heading: `Week of ${shortDay(w.monday)}`, lines: [`${w.sessions} session${w.sessions === 1 ? '' : 's'}`, w.low ? 'Under 3' : null] }));
      hit.addEventListener('mouseleave', hideTip);
      return [bar, w.low && w.recent ? svg('text', { x: x + bw / 2 - 1, y: y(w.sessions) - 3, 'text-anchor': 'middle', class: 'axis-text low-mark' }, '!') : null, hit];
    }),
    svg('text', { x: L, y: H - 6, class: 'axis-text' }, shortDay(weeks[0].monday)),
    svg('text', { x: W - R, y: H - 6, 'text-anchor': 'end', class: 'axis-text' }, 'this week'),
  );
}

function bodyLogCard(d, key) {
  const last = d.body.points.at(-1);
  const input = (label, unit, value, step) => h('label', { class: 'field' }, h('span', {}, label), h('input', { type: 'number', min: 0, step, inputmode: 'decimal', value: value ?? '', placeholder: unit, class: 'num-in' }));
  const todays = last?.day === key ? last : null;
  const weight = input('Weight (kg)', 'kg', todays?.weight, 0.1);
  const waist = input('Waist (cm)', 'cm', todays?.waist, 0.5);
  const note = h('input', { type: 'text', placeholder: 'Note (optional)', value: todays?.note ?? '', 'aria-label': 'Note' });
  const read = (f) => numberOf(f.querySelector('input'));
  const save = oneAtATime(async () => {
    if (!read(weight)) return say('Put in your weight', true);
    try {
      await api(`/health/weight/${key}`, { method: 'PUT', body: { weight: read(weight), waist: read(waist), note: note.value.trim() || null } });
      say('Saved');
      await render();
    } catch (error) {
      handle(error);
    }
  });
  const diff = d.body.difference;
  return card('Body log', d.body.targetToday !== null ? `Target today ${kg(d.body.targetToday)}` : null,
    h('div', { class: 'row', style: { alignItems: 'flex-end' } }, weight, waist, h('label', { class: 'field grow' }, h('span', {}, 'Note'), note), h('button', { class: 'btn primary', onclick: save }, todays ? 'Update' : 'Save')),
    diff !== null ? h('p', { class: 'hint', style: { marginTop: '10px' } }, `7-day average is ${signed(diff, 'kg')} from the target line${Math.abs(diff) <= 0.5 ? ': right on it' : diff < 0 ? ': under it' : ': over it'}.`) : null,
  );
}

async function trainingProgress(key) {
  const d = await api(`/training/progress?date=${key}`);
  const recent = d.weeks.filter((w) => w.recent && w.monday !== d.weeks.at(-1).monday);
  const avg = recent.length ? recent.reduce((n, w) => n + w.sessions, 0) / recent.length : null;
  const lastQ = [...d.quarters].reverse().find((q) => q.change !== null);
  const final = d.aim.at(-1);
  const flagged = await api('/training/flagged');
  const bodyFrom = shiftDay(key, -182);
  return [
    h('div', { class: 'stats' },
      stat('Sessions a week', avg === null ? '—' : n1(avg), `average, last 12 weeks · ${recent.filter((w) => w.low).length} under 3`),
      stat('On track', d.onTrack.share === null ? '—' : pct(d.onTrack.share), d.onTrack.behind.length ? `behind: ${d.onTrack.behind.join(', ')}` : `of ${d.onTrack.counted} exercises`),
      stat('Strength, last quarter', lastQ ? `${lastQ.change > 0 ? '+' : ''}${n1(lastQ.change)}%` : '—', lastQ ? `median across exercises${lastQ.vsPrevious !== null ? ` · ${lastQ.vsPrevious > 0 ? '+' : ''}${n1(lastQ.vsPrevious)} vs the quarter before` : ''}` : null),
      stat('Bodyweight', d.body.difference === null ? '—' : signed(d.body.difference, 'kg'), d.body.targetToday !== null ? `7-day average vs target ${kg(d.body.targetToday)}` : null),
    ),
    d.flags.length || d.stalled.length
      ? h('div', { class: 'callout', style: { marginBottom: '16px' } }, d.flags.map((f) => h('div', {}, h('b', {}, f.message))), d.stalled.length ? h('div', {}, `Stalled: ${d.stalled.join(', ')}`) : null)
      : null,
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'stack' },
        card('Aim against actual', 'All weighted lifts, as % of their Nov 27 goal',
          timeChart({
            label: 'Median lift as % of its final goal: plan against actual',
            series: [
              { name: 'Plan', cls: 'aim', dashed: true, points: d.aim.filter((p) => p.aim !== null).map((p) => ({ day: p.day, v: p.aim })) },
              { name: 'You (median)', cls: 'actual', points: d.aim.filter((p) => p.actual !== null).map((p) => ({ day: p.day, v: p.actual })) },
            ],
            band: d.aim.filter((p) => p.low !== null).map((p) => ({ day: p.day, lo: p.low, hi: p.high })),
            format: (v) => `${Math.round(v)}%`,
          }),
          chartLegend([['actual', 'You: median lift'], ['band', 'Middle half of lifts'], ['aim dashed', 'Plan']]),
          h('p', { class: 'hint' }, `Pull-ups are left out (their goal is added load). ${final ? `By ${new Date(parseDay(final.day)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })} the plan reaches 100%.` : ''}`),
        ),
        card('Sessions a week', 'The last 12 weeks are highlighted; ! marks weeks under 3', weeksChart(d.weeks)),
        card('Quarter by quarter', 'Median change in working weight across exercises',
          h('table', { class: 'plan-table' },
            h('thead', {}, h('tr', {}, ['Quarter', 'Change', 'Vs the one before'].map((t) => h('th', {}, t)))),
            h('tbody', {}, [...d.quarters].reverse().map((q) => h('tr', {},
              h('td', {}, `${shortDay(q.from)} → ${shortDay(q.to)}${q.partial ? ' (so far)' : ''}`),
              h('td', { class: 'num' }, q.change === null ? '—' : `${q.change > 0 ? '+' : ''}${n1(q.change)}%`),
              h('td', { class: 'num' }, q.vsPrevious === null ? '—' : `${q.vsPrevious > 0 ? '+' : ''}${n1(q.vsPrevious)} pts`),
            ))),
          )),
      ),
      h('div', { class: 'stack' },
        bodyLogCard(d, key),
        card('Bodyweight against target', 'Slow lean bulk',
          timeChart({
            label: 'Bodyweight 7-day average against the target line',
            from: d.body.points.length ? (d.body.points[0].day > bodyFrom ? d.body.points[0].day : bodyFrom) : key,
            to: d.body.targets.at(-1)?.day,
            series: [
              { name: 'Target', cls: 'aim', dashed: true, points: d.body.targets.map((t) => ({ day: t.day, v: t.weight })) },
              { name: '7-day average', cls: 'actual', points: d.body.average.map((p) => ({ day: p.day, v: p.weight })) },
              { name: 'Weighed', cls: 'raw', dots: true, points: d.body.points.map((p) => ({ day: p.day, v: p.weight, note: p.note })) },
            ],
            format: (v) => `${n1(v)}`,
          }),
          chartLegend([['actual', '7-day average'], ['raw', 'Weigh-ins'], ['aim dashed', 'Target']]),
          h('table', { class: 'plan-table', style: { marginTop: '10px' } },
            h('thead', {}, h('tr', {}, ['Checkpoint', 'Weight', 'Lean', 'FFMI'].map((t) => h('th', {}, t)))),
            h('tbody', {}, d.body.targets.map((t) => h('tr', {}, h('td', {}, t.label), h('td', { class: 'num' }, kg(t.weight)), h('td', { class: 'num' }, t.lean === null ? '—' : kg(t.lean)), h('td', { class: 'num' }, t.ffmi === null ? '—' : n1(t.ffmi)))))),
        ),
        card('Waist', 'A growing waist while lifts stall means holding calories',
          d.body.points.filter((p) => p.waist !== null).length >= 2
            ? timeChart({ label: 'Waist over time', height: 150, series: [{ name: 'Waist', cls: 'actual', dots: true, points: d.body.points.filter((p) => p.waist !== null).map((p) => ({ day: p.day, v: p.waist })) }], format: (v) => `${n1(v)}` })
            : h('p', { class: 'empty' }, 'Measure your waist on two days to see a trend.')),
        flagged.length ? flaggedCard(flagged) : null,
      ),
    ),
  ];
}

// ---- strength score and balance (strength.ts), with the body figure (bodyFigure.ts)

const FIGURE_LEGEND = {
  level: [['bf-none', 'No recent lifts'], ['bf-l0', 'Below beginner'], ['bf-l1', 'Beginner'], ['bf-l2', 'Novice'], ['bf-l3', 'Intermediate'], ['bf-l4', 'Advanced'], ['bf-l5', 'Elite']],
  relative: [['bf-none', 'No recent lifts'], ['bf-r-far', 'Far behind your average'], ['bf-r-behind', 'Behind'], ['bf-r-near', 'Near your average'], ['bf-r-ahead', 'Ahead']],
};
const stored = (key, values, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return values.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
};
const remember = (key, v) => {
  try {
    localStorage.setItem(key, v);
  } catch {}
};
// Set in Settings; kept on this PC.
let strengthStandards = stored('raqib.strengthStandards', ['men', 'women'], 'men');
// How the figure shades the muscles: against your own average, or by level.
let figureMode = stored('raqib.figureMode', ['relative', 'level'], 'relative');

/** The Settings card for the strength standards. */
function strengthStandardsCard() {
  return card('Strength score', null,
    h('p', { class: 'hint', style: { marginBottom: '12px' } }, 'Which bodyweight standards the strength score uses. Approximate ratios for each group’s reference lift.'),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Standards' },
      [['men', "Men's standards"], ['women', "Women's standards"]].map(([v, name]) =>
        h('button', { type: 'button', role: 'radio', class: v === strengthStandards ? 'on' : '', 'aria-checked': String(v === strengthStandards), onclick: () => {
          strengthStandards = v;
          remember('raqib.strengthStandards', v);
          say('Saved');
          render();
        } }, name))));
}

const levelText = (g) => g.level ?? (g.score === null ? 'No recent lifts' : 'Below beginner');
const CONFIDENCE = { high: 'High', medium: 'Medium', low: 'Low' };
/** How sure a group's score is, and why: its best lift is the reference lift or a conversion. */
const confidenceCell = (g) => g.confidence
  ? [h('div', { class: 'conf' }, h('i', { class: `conf-dot ${g.confidence}`, 'aria-hidden': 'true' }), CONFIDENCE[g.confidence]),
    h('div', { class: 'hint' }, g.id === 'tibialis' ? 'estimated scale · weight per foot' : g.confidence === 'high' ? 'scored on the lift itself' : `${g.best.exercise}, converted`)]
  : '—';
/** Points into the current level, 0–99; null at Elite or without a score. */
const intoLevel = (score) => (score === null || score >= 500 ? null : score % 100);

function focusCard(items) {
  return card('Focus next', 'What would change these numbers most',
    h('ul', { class: 'focus-list' }, items.map((f) => h('li', { class: `focus-item ${f.kind}` }, h('b', {}, f.title), h('span', { class: 'hint' }, f.detail)))));
}
const liftText = (l) => `${l.weight === null ? 'BW' : `${n1(l.weight)} kg`} × ${l.reps}`;

/** A group's score over the trend, as a small line; scaled to at least 40 points so a flat line looks flat. */
function scoreSparkline(values, label) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v !== null && v !== undefined);
  if (pts.length < 2) return null;
  const W = 72, H = 22, n = values.length - 1;
  const vs = pts.map(([, v]) => v);
  let lo = Math.min(...vs), hi = Math.max(...vs);
  if (hi - lo < 40) {
    const mid = (hi + lo) / 2;
    lo = mid - 20;
    hi = mid + 20;
  }
  const x = (i) => 1 + (i / n) * (W - 2);
  const y = (v) => H - 2 - ((v - lo) / (hi - lo)) * (H - 4);
  return svg('svg', { class: 'spark', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': label },
    svg('polyline', { points: pts.map(([i, v]) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ') }));
}

/** Points into the level, as a bar, with what's left to the next one. */
function levelProgress(score, next) {
  const into = intoLevel(score);
  if (into === null) return null;
  return h('div', { class: 'lvl-prog', role: 'img', 'aria-label': `${into}% of the way to ${next?.level ?? 'the next level'}` },
    h('span', { style: { width: `${into}%` } }));
}

// Preserve blank weeks on the time axis. A gap means there was no score.
function muscleHistory(g, trend) {
  const weeks = trend.map((p) => ({ day: p.day, score: p.groups[g.id] ?? null }));
  const values = weeks.map((w) => w.score).filter((v) => v !== null);
  if (values.length < 2) return h('p', { class: 'hint' }, 'A trend will appear after two weeks with scores.');
  const prior = weeks.at(-5)?.score;
  const change = prior == null || g.score === null ? null : g.score - prior;
  const lo = Math.max(0, Math.floor((Math.min(...values) - 10) / 25) * 25);
  const hi = Math.ceil((Math.max(...values) + 10) / 25) * 25;
  const x = (i) => 32 + i * 318 / (weeks.length - 1);
  const y = (score) => 9 + (hi - score) * 70 / (hi - lo);
  const marker = svg('line', { y1: 5, y2: 84, class: 'crosshair' });
  const dot = svg('circle', { r: 5, class: 'dot actual' });
  const chart = svg('svg', { class: 'time-chart muscle-chart', viewBox: '0 0 360 90', 'aria-hidden': 'true' },
    [lo, hi].map((v) => [svg('line', { x1: 32, x2: 350, y1: y(v), y2: y(v), class: 'grid-line' }),
      svg('text', { x: 25, y: y(v) + 4, 'text-anchor': 'end', class: 'axis-text' }, String(v))]),
    svg('path', { class: 'series actual', d: weeks.map((w, i) => w.score === null ? '' :
      `${weeks[i - 1]?.score == null ? 'M' : 'L'}${x(i)} ${y(w.score)}`).join(' ') }),
    weeks.map((w, i) => w.score === null ? null : svg('circle', { r: 2.6, class: 'dot actual', cx: x(i), cy: y(w.score) })),
    marker, dot);
  const picker = h('select', { 'aria-label': 'Weekly muscle score' },
    weeks.map((w, i) => h('option', { value: i }, `${shortDay(w.day)} · ${w.score ?? 'No score'}`)).reverse());
  const select = (i) => {
    picker.value = String(i);
    marker.setAttribute('x1', x(i));
    marker.setAttribute('x2', x(i));
    dot.setAttribute('cx', x(i));
    dot.setAttribute('cy', y(weeks[i].score ?? lo));
    dot.setAttribute('visibility', weeks[i].score === null ? 'hidden' : 'visible');
  };
  picker.addEventListener('change', () => select(Number(picker.value)));
  chart.addEventListener('click', (event) => {
    const rect = chart.getBoundingClientRect();
    const at = ((event.clientX - rect.left) / rect.width * 360 - 32) / 318;
    select(Math.round(Math.min(1, Math.max(0, at)) * (weeks.length - 1)));
  });
  select(weeks.length - 1);
  return h('section', {}, h('div', { class: 'muscle-pair' }, h('strong', {}, 'Weekly score'),
    change !== null ? h('span', { class: 'hint' }, `${change > 0 ? '+' : ''}${change} in 4 weeks`) : null),
    chart, h('div', { class: 'muscle-pair' }, h('span', { class: 'hint' }, shortDay(weeks[0].day)), picker));
}

function muscleDialog(d, g) {
  if (!g || document.querySelector('dialog[open]')) return;
  const plan = (d.planLifts ?? []).filter((lift) => lift.group === g.id);
  const dialog = h('dialog', { class: 'task-dialog templates muscle-dialog', 'aria-labelledby': 'muscle-title' });
  const close = () => dialog.close();
  dialog.append(h('div', { class: 'stack' },
    h('header', {}, h('h2', { id: 'muscle-title' }, g.name), h('button', { class: 'btn ghost sm', onclick: close }, 'Close')),
    h('div', { class: 'muscle-score' },
      h('div', { class: 'muscle-pair' }, h('strong', {}, g.score ?? '—', ' · ', levelText(g)),
        g.next ? h('span', {}, `${g.next.score - g.score} to ${g.next.level}`) : null),
      levelProgress(g.score, g.next),
      g.best ? h('p', {}, h('bdi', { dir: 'auto' }, g.best.exercise), ' · ', liftText(g.best))
        : h('p', {}, 'Log a qualifying set of ', g.reference, ' or a matching exercise to see a score.'),
      g.lapsed ? h('p', { class: 'warn-ink' }, `Older result · kept until ${shortDay(g.keptUntil)}`) : null,
      g.next ? h('p', {}, g.milestone ? [h('b', {}, '+25 points'), ' · ', liftText(g.milestone), h('br')] : null,
        h('b', {}, g.next.level), ' · ', liftText(g.next)) : null),
    muscleHistory(g, d.trend),
    g.lifts.length ? h('section', {}, h('strong', {}, 'Best set per exercise'),
      g.lifts.map((l) => h('div', { class: 'muscle-pair muscle-item' },
        h('div', {}, h('bdi', { dir: 'auto' }, l.exercise), h('p', { class: 'hint' }, shortDay(l.day), ' · ', liftText(l))),
        h('b', { class: 'num' }, l.score))),
      h('p', { class: 'hint' }, `The highest score counts. ${CONFIDENCE[g.confidence]} confidence. `,
        g.id === 'tibialis' ? 'Estimated scale using the weight on one foot.' : `Reference lift · ${g.reference}.`)) : null,
    plan.length ? h('section', {}, h('strong', {}, 'In your current plan'),
      plan.map((l) => h('a', { class: 'muscle-pair muscle-item', href: '#exercise/' + l.id, onclick: close },
        h('bdi', { dir: 'auto' }, l.name), h('span', { class: 'hint' }, l.day, ' →')))) : null,
  ));
  window.addEventListener('hashchange', close, { once: true });
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', close);
    dialog.remove();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

// The figure picks out a group; the table rows pick out the same one.
let showFigureGroup = () => {};

/** The figure: hovering, clicking or tabbing to a muscle names its group and picks out its row. */
function bodyFigure(d) {
  const wrap = h('div', { class: 'figure-wrap' });
  // Built by the server from fixed shapes; group names are escaped there.
  wrap.innerHTML = figureMode === 'relative' && d.figureRelative ? d.figureRelative : d.figure;
  const readout = h('p', { class: 'hint figure-readout', 'aria-live': 'polite' }, 'Select a muscle or its score for history and targets.');
  const byId = new Map(d.scores.groups.map((g) => [g.id, g]));
  const show = (id) => {
    const g = byId.get(id);
    if (!g) return;
    readout.textContent = `${g.name}: ${g.score ?? '—'} · ${levelText(g)}${g.best ? ` — ${g.best.exercise}, ${liftText(g.best)}` : ''}`;
    wrap.querySelectorAll('.bf-m, .bf-num').forEach((m) => m.classList.toggle('bf-on', m.dataset.group === id));
    document.querySelectorAll('.strength-row').forEach((r) => r.classList.toggle('on', r.dataset.group === id));
  };
  showFigureGroup = show;
  wrap.addEventListener('pointerover', (e) => e.target.dataset?.group && show(e.target.dataset.group));
  const open = (id) => {
    show(id);
    muscleDialog(d, byId.get(id));
  };
  wrap.addEventListener('click', (e) => e.target.dataset?.group && open(e.target.dataset.group));
  wrap.addEventListener('keydown', (e) => {
    if (!e.target.dataset?.group || !['Enter', ' '].includes(e.key)) return;
    e.preventDefault();
    if (!e.repeat) open(e.target.dataset.group);
  });
  wrap.addEventListener('focusin', (e) => e.target.dataset?.group && show(e.target.dataset.group));
  const mode = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Shading' },
    [['relative', 'vs your average'], ['level', 'Level']].map(([v, name]) =>
      h('button', { type: 'button', role: 'radio', class: v === figureMode ? 'on' : '', 'aria-checked': String(v === figureMode), onclick: () => {
        figureMode = v;
        remember('raqib.figureMode', v);
        render();
      } }, name)));
  return [h('div', { class: 'row figure-mode' }, mode), wrap, readout, h('div', { class: 'chart-legend figure-legend' }, FIGURE_LEGEND[figureMode].map(([cls, name]) => h('span', {}, h('i', { class: `key bf-key ${cls}` }), name)))];
}

function balanceRow(p) {
  const lean = p.diff === null ? 0 : Math.max(-1, Math.min(1, p.diff / 200));
  return h('div', { class: 'bal' },
    h('div', { class: 'bal-names' }, h('span', {}, `${p.a.name} `, h('b', { class: 'num' }, p.a.score ?? '—')), h('span', {}, h('b', { class: 'num' }, p.b.score ?? '—'), ` ${p.b.name}`)),
    h('div', { class: 'bal-track', role: 'img', 'aria-label': p.message },
      h('i', { class: 'bal-mid' }),
      p.diff !== null ? h('span', { class: `bal-fill${p.status === 'balanced' ? ' ok' : ''}`, style: lean < 0 ? { left: '50%', width: `${-lean * 50}%` } : { right: '50%', width: `${lean * 50}%` } }) : null),
    h('p', { class: 'hint' }, p.status === 'balanced' ? '✓ Balanced' : p.status === 'unknown' ? p.message : `⚠ ${p.message}`));
}

/** The next level and, when that's far, a nearer step; with how big a jump it is on the bar. */
function nextCell(g) {
  if (!g.next || !g.best) return '—';
  const jump = g.best.weight && g.next.weight ? Math.round(((g.next.weight - g.best.weight) / g.best.weight) * 100) : null;
  return [
    g.milestone ? [h('div', {}, `Next +25: ${liftText(g.milestone)}`), h('div', { class: 'hint' }, `on ${g.best.exercise}`)] : null,
    h('div', { class: g.milestone ? 'hint' : '' }, `${g.next.level}: ${liftText(g.next)}${jump !== null && jump > 0 ? ` (+${jump}%)` : ''}`),
    g.milestone ? null : h('div', { class: 'hint' }, `on ${g.best.exercise}`),
  ];
}

async function trainingStrength(key) {
  let d;
  try {
    d = await api(`/training/strength?date=${key}&standards=${strengthStandards}`);
  } catch (error) {
    // This page is read from disk on each load, the server only at start: a tracker started
    // before the strength score was added has no route for it yet.
    if (error.message !== 'Not found') throw error;
    return card('Strength score', 'Needs a restart', h('p', { class: 'empty' }, 'رقيب was started before the strength score was added. Restart it (raqib stop, then raqib start) to see this page.'));
  }
  const s = d.scores;
  if (s.bodyweight === null) {
    return card('Strength score', 'Scores are for your bodyweight', h('p', { class: 'empty' }, 'Log a weigh-in under Food and weight first.'));
  }
  // Weekly up to today: five points back is four weeks ago.
  const then = d.trend.at(-5)?.overall ?? null;
  const change = s.overall !== null && then !== null ? s.overall - then : null;
  const b = d.balance;
  const scored = s.groups.filter((g) => g.score !== null);
  const off = b.pairs.filter((p) => p.status !== 'balanced');
  const overallInto = intoLevel(s.overall);
  const overallNext = s.overall !== null && s.overall < 500 ? (Math.floor(s.overall / 100) + 1) * 100 : null;
  const nextName = overallNext ? ['Beginner', 'Novice', 'Intermediate', 'Advanced', 'Elite'][overallNext / 100 - 1] : null;
  const weighed = s.bodyweightDay ? `weighed ${shortDay(s.bodyweightDay)}` : 'bodyweight';
  const gains = (d.gains ?? []).filter((g) => g.change > 0).slice(0, 3);
  return [
    h('div', { class: 'stats' },
      stat('Strength score', s.overall ?? '—', s.overall === null ? (scored.length ? 'individual levels only' : 'no recent lifts') : `${s.overallLevel ?? 'Below beginner'}${overallNext ? ` · ${overallNext - s.overall} to ${nextName}` : ''}`),
      stat('Upper body', s.upper ?? '—', 'chest, back, shoulders, arms'),
      stat('Lower body', s.lower ?? '—', 'quads, glutes, hamstrings'),
      stat('Last 4 weeks', change === null ? '—' : `${change > 0 ? '+' : ''}${change}`, `points overall · ${n1(s.bodyweight)} kg, ${weighed}`),
    ),
    overallInto !== null ? h('div', { class: 'overall-prog' },
      h('span', { class: 'hint' }, `${s.overallLevel ?? 'Below beginner'} ${Math.floor(s.overall / 100) * 100}`),
      h('div', { class: 'lvl-prog wide', role: 'img', 'aria-label': `${overallInto}% of the way to ${nextName}` }, h('span', { style: { width: `${overallInto}%` } })),
      h('span', { class: 'hint' }, `${nextName} ${overallNext}`)) : null,
    d.focus?.length ? h('div', { style: { marginBottom: '16px' } }, focusCard(d.focus)) : null,
    h('div', { class: 'grid cols-2' },
      h('div', { class: 'stack' },
        card('Muscle levels', figureMode === 'relative' ? 'Each group against the average of the others' : 'Each group shaded by its level: darker is stronger', ...bodyFigure(d)),
        card('Over 6 months', 'Overall score, week by week',
          timeChart({ label: 'Overall strength score week by week', height: 170, series: [{ name: 'Strength score', cls: 'actual', dots: true, points: d.trend.filter((p) => p.overall !== null).map((p) => ({ day: p.day, v: p.overall })) }], format: (v) => String(Math.round(v)) }),
          gains.length ? h('p', { class: 'hint gains' }, 'Biggest gains: ', gains.map((g, i) => [i ? ', ' : '', h('b', {}, `${g.name} +${g.change}`)])) : null),
      ),
      h('div', { class: 'stack' },
        card('Strength balance', 'Groups 40+ points apart are out of balance',
          scored.length < 3
            ? h('p', { class: 'empty' }, 'Train at least three muscle groups to see how they balance.')
            : [
                off.length ? null : h('p', { class: 'hint' }, '✓ Every pair is within 40 points.'),
                b.pairs.map(balanceRow),
                b.leading.length ? h('p', { class: 'hint' }, `Strongest: ${b.leading.map((g) => `${g.name} (+${g.ahead})`).join(', ')}.`) : null,
              ]),
      ),
    ),
    h('div', { style: { marginTop: '16px' } }, card('Muscle groups', 'Best lift in 90 days, as a 1RM on the reference lift for your weight; 100 points a level',
      h('div', { class: 'table-wrap', tabindex: 0, role: 'region', 'aria-label': 'Muscle group scores' }, h('table', { class: 'plan-table strength-table' },
        h('thead', {}, h('tr', {}, ['Group', 'Score · 6 months', 'Level', 'Best lift', 'Confidence', 'Next'].map((t) => h('th', {}, t)))),
        h('tbody', {}, s.groups.map((g) => h('tr', { class: 'strength-row', 'data-group': g.id, onpointerenter: () => showFigureGroup(g.id) },
          h('td', {}, h('button', { type: 'button', class: 'muscle-link', 'aria-haspopup': 'dialog', onclick: () => muscleDialog(d, g) }, g.name)),
          h('td', {}, h('div', { class: 'score-cell' }, h('span', { class: 'num' }, g.score ?? '—'), scoreSparkline(d.trend.map((p) => p.groups[g.id] ?? null), `${g.name} over 6 months`))),
          h('td', {}, h('span', { class: `badge${g.level ? ' accent' : ''}` }, levelText(g)), levelProgress(g.score, g.next)),
          h('td', {}, g.best
            ? [h('div', {}, g.best.exercise), h('div', { class: 'hint' }, `${liftText(g.best)} · ${shortDay(g.best.day)}`),
                g.lapsed ? h('div', { class: 'hint warn-ink' }, `Not trained in 90 days · kept until ${shortDay(g.keptUntil)}`)
                  : g.keptUntil && parseDay(g.keptUntil) - parseDay(key) <= 21 * 86400000 ? h('div', { class: 'hint warn-ink' }, `Ages out after ${shortDay(g.keptUntil)}`) : null]
            : h('span', { class: 'hint' }, `Log a ${g.reference.toLowerCase()} or similar`)),
          h('td', {}, confidenceCell(g)),
          h('td', {}, nextCell(g)),
        ))))),
      s.uncounted?.length ? h('details', { class: 'uncounted' }, h('summary', { class: 'hint' }, `${s.uncounted.length} logged ${s.uncounted.length === 1 ? 'lift counts' : 'lifts count'} toward no group`), h('p', { class: 'hint' }, s.uncounted.join(' · '))) : null,
      h('p', { class: 'hint', style: { marginTop: '12px' } },
        `${strengthStandards === 'women' ? "Women's" : "Men's"} standards (change in `, h('a', { href: '#settings' }, 'Settings'), '). Scores use bodyweight benchmarks and sets of up to 15 reps. Machine loads are approximate. For standing single-leg machine calf raises, we double the logged load to estimate a two-leg lift.'),
      h('p', { class: 'hint' }, 'Tibialis levels use an estimated scale based on the weight lifted by one foot. All scored muscles count toward comparisons. The overall score still uses the original eight groups.'))),
  ];
}

function flaggedCard(list) {
  return card('Check these sets', 'Imported sets that look like typos are left out of the plan until you keep or remove them',
    h('ul', { class: 'list' }, list.slice(0, 20).map((s) => h('li', {},
      h('span', { class: 'grow' }, h('div', { class: 'text' }, s.exercise), h('div', { class: 'hint' }, `${shortDay(s.day)} · ${s.reps ?? '?'} × ${n1(s.weight)} kg`)),
      h('button', { class: 'btn sm', onclick: () => act(() => api(`/training/flagged/${s.id}`, { method: 'POST' })) }, 'It was right'),
      h('button', { class: 'btn sm ghost danger', onclick: (event) => stageSetRemoval(event, s.exercise + ' set', s.id) }, 'Remove'),
    ))),
    list.length > 20 ? h('p', { class: 'hint' }, `… and ${list.length - 20} more`) : null);
}

// ---- one exercise

async function exercisePage(id) {
  setTopnav(null);
  const v = await api(`/training/exercises/${id}`);
  const e = v.exercise;
  const p = v.progress;
  const sug = v.suggestion;
  const first = v.checkpoints[0]?.day ?? today();
  const from = v.sessions.length ? (v.sessions[0].day > shiftDay(first, -365) ? v.sessions[0].day : shiftDay(first, -365)) : shiftDay(first, -30);
  const shown = v.sessions.filter((s) => s.day >= from);
  const sessionNote = (s) => [repsText(s.reps), s.formReset ? 'form reset' : null, s.copied ? 'maybe copied' : null].filter(Boolean).join(' · ');
  const chart = timeChart({
    label: `${e.name}: working weight against the plan`,
    from,
    to: v.checkpoints.at(-1)?.day,
    yFloor: e.bodyweight ? 0 : null,
    series: [
      { name: 'Plan', cls: 'aim', dashed: true, points: v.checkpoints.map((c) => ({ day: c.day, v: c.weight })) },
      { name: 'Working weight', cls: 'actual', dots: true, points: shown.map((s) => ({ day: s.day, v: s.weight, note: sessionNote(s), faded: s.copied })) },
    ],
    markers: [
      ...v.checkpoints.map((c) => ({ day: c.day, v: c.weight, cls: 'aim', shape: 'diamond', label: `${c.label} goal: ${wLabel(c.weight, e)}` })),
      ...shown.filter((s) => s.formReset).map((s) => ({ day: s.day, v: s.weight, cls: 'reset', shape: 'square', label: 'Form reset: lowered on purpose' })),
    ],
    format: (val) => (e.bodyweight ? (Math.round(val * 10) / 10 === 0 ? 'BW' : `+${n1(val)}`) : n1(val)),
  });
  const selected = Number(location.hash.split('/')[2]);
  const rows = [...v.sessions].reverse().filter((s, i) => i < 40 || s.workoutId === selected);
  return [
    h('div', { class: 'page-head' },
      h('div', {}, h('p', {}, h('a', { href: '#health' }, 'Health'), ' › ', v.day), h('h1', {}, e.name),
        h('p', {}, `${e.sets} × ${e.repMin}–${e.repMax} · step ${n1(e.step)} kg${e.laterSlot ? ' · later slot' : ''}${e.perHand ? ' · per hand' : ''}${e.perSide ? ' · per side' : ''}${e.bodyweight ? ' · weight = added load' : ''}`)),
      statusBadge(p, v.currentLabel !== null),
    ),
    h('div', { class: 'stats' },
      stat('Next time', `${v.suggestedLabel} × ${sug.sets} sets`, sug.setsReason ? sug.setsReason : sug.beat ? `beat ${repsText(sug.beat)}` : sug.verdict ? sug.verdict.message : 'from the plan'),
      stat('Now', v.currentLabel ?? '—', sug.verdict && sug.last ? h('span', {}, verdictBadge(sug.verdict), ` ${repsText(sug.last.reps)} on ${shortDay(sug.last.day)}`) : 'no sessions yet'),
      stat('Goal', p ? wLabel(p.goal.weight, e) : '—', p ? `by ${shortDay(p.goal.day)} · ${pct(p.ratio)} · expected now ${wLabel(Math.round(p.expected * 2) / 2, e)}` : null),
      stat('Add weight at', `${sug.threshold} reps`, `total; no set under ${sug.lowestOk}${e.laterSlot ? ' (lowered: later slot)' : ''}`),
    ),
    v.flags.length ? h('div', { class: 'callout', style: { marginBottom: '16px' } }, v.flags.map((f) => h('div', {}, f.message))) : null,
    card('Working weight against the plan', v.comparedWith === 'history' ? 'Verdicts compare with imported history until you log it on its plan day' : null,
      chart,
      chartLegend([['actual', 'Working weight'], ['aim dashed', 'Plan'], ['aim diamond', 'Checkpoint goal'], ['reset square', 'Form reset']]),
    ),
    h('div', { class: 'grid cols-2', style: { marginTop: '16px' } },
      card('Sessions', `${v.sessions.length} in all`,
        rows.length
          ? h('div', { class: 'table-wrap', tabindex: 0, 'aria-label': 'Session history', role: 'region' }, h('table', { class: 'plan-table session-table' },
              h('thead', {}, h('tr', {}, ['Day', 'Weight', 'Reps', 'Verdict', '', ''].map((t) => h('th', {}, t)))),
              h('tbody', {}, rows.map((s) => sessionSetsRow(s, e, v.days, (edit) => h('tr', {
                class: s.workoutId === selected ? 'is-today' : s.copied ? 'faded' : '', id: 'session-' + s.workoutId,
              },
                h('td', {}, shortDay(s.day)),
                h('td', { class: 'num' }, wLabel(s.weight, e)),
                h('td', { class: 'num' }, repsText(s.reps)),
                h('td', {}, verdictBadge(s.verdict)),
                h('td', { class: 'hint' }, [s.formReset ? 'form reset' : null, s.copied ? 'maybe copied' : null, s.planDayId === null ? 'imported' : null, s.note].filter(Boolean).join(' · ')),
                h('td', { class: 'row-action' }, edit),
              ))))))
          : h('p', { class: 'empty' }, 'No sessions yet.')),
      exerciseEditCard(v),
    ),
  ];
}

/** A session's row in the table, which its Edit button swaps for a form with its day and every set of it. */
function sessionSetsRow(s, e, days, row) {
  const name = `${shortDay(s.day)}, ${e.name}`;
  const button = h('button', { type: 'button', class: 'btn sm', 'aria-label': `Edit ${name}`, onclick: () => open() }, 'Edit');
  const view = row(button);
  const unit = e.bodyweight ? 'Added kg' : e.perHand ? 'kg per hand' : e.perSide ? 'kg per side' : 'kg';
  const open = () => {
    const removed = [];
    let sets = [];
    const list = h('div', { class: 'set-edit-list' });
    const dayFields = workoutDayFields(s, days);
    const draw = () => list.replaceChildren(...sets.map((x, i) => {
      x.label.textContent = `Set ${i + 1}`;
      x.weight.setAttribute('aria-label', `Set ${i + 1}: ${unit}`);
      x.reps.setAttribute('aria-label', `Set ${i + 1}: reps`);
      x.remove.setAttribute('aria-label', `Remove set ${i + 1}`);
      return x.el;
    }));
    const add = (id, weight, reps, flag = null) => {
      const x = {
        id, was: [weight, reps], label: h('b', {}),
        weight: h('input', { type: 'number', step: 'any', min: e.bodyweight ? -500 : 0, max: 1000, inputmode: 'decimal', required: true, class: 'num-in', value: weight }),
        reps: h('input', { type: 'number', step: 1, min: 0, max: 1000, inputmode: 'numeric', required: true, class: 'num-in', value: reps }),
        remove: h('button', { type: 'button', class: 'btn icon sm', onclick: () => {
          if (id !== null) removed.push(id);
          sets = sets.filter((y) => y !== x);
          draw();
        } }, '×'),
      };
      x.el = h('div', { class: 'set-edit' }, x.label, x.weight, h('span', { class: 'hint' }, `${unit} ×`), x.reps, h('span', { class: 'hint' }, 'reps'), x.remove,
        flag === 'outlier' ? h('span', { class: 'hint' }, 'likely typo, not counted') : flag === 'form' ? h('span', { class: 'hint' }, 'form, not counted') : null);
      sets.push(x);
      return x;
    };
    for (const x of s.sets) add(x.id, x.weight ?? 0, x.reps ?? '', x.flag);
    const close = () => {
      form.replaceWith(view);
      button.focus();
    };
    const save = oneAtATime(async (event) => {
      event.preventDefault();
      const changed = sets.filter((x) => x.id === null || Number(x.weight.value) !== x.was[0] || x.reps.value !== String(x.was[1]));
      const move = dayFields.change();
      if (!changed.length && !removed.length && !move) return close();
      if (!sets.length && !confirm(`Remove every set of ${name}?`)) return;
      try {
        if (move) await api(`/exercise/workouts/${s.workoutId}`, { method: 'PATCH', body: move });
        if (changed.length || removed.length) await api(`/training/sessions/${s.workoutId}`, { method: 'PUT', body: { exerciseId: e.id, removed, sets: changed.map((x) => ({ id: x.id, weight: Number(x.weight.value), reps: Number(x.reps.value) })) } });
        say('Session corrected');
        await render();
      } catch (error) {
        handle(error);
      }
    });
    const form = h('tr', { class: 'set-edit-row' }, h('td', { colspan: 6 },
      h('form', { onsubmit: save, onkeydown: (event) => event.key === 'Escape' && close() },
        dayFields.el,
        h('p', { class: 'hint' }, 'The date and plan day are for the whole workout, not only this exercise.'),
        list,
        h('div', { class: 'row' },
          h('button', { type: 'submit', class: 'btn primary sm' }, 'Save'),
          h('button', { type: 'button', class: 'btn sm', onclick: () => {
            const last = sets.at(-1);
            const x = add(null, last ? last.weight.value : s.weight, last ? last.reps.value : '');
            draw();
            x.reps.select();
          } }, 'Add a set'),
          h('button', { type: 'button', class: 'btn sm', onclick: close }, 'Cancel')))));
    draw();
    view.replaceWith(form);
    sets[0]?.weight.focus();
  };
  return view;
}

function exerciseEditCard(v) {
  const e = v.exercise;
  const field = (label, value, step = 1) => {
    const input = h('input', { type: 'number', value, step, min: 0, class: 'num-in' });
    return [h('label', { class: 'field' }, h('span', {}, label), input), input];
  };
  const [setsF, sets] = field('Sets', e.sets);
  const [loF, lo] = field('Reps from', e.repMin);
  const [hiF, hi] = field('to', e.repMax);
  const [stepF, step] = field('Step kg', e.step, 0.5);
  const later = h('input', { type: 'checkbox', checked: e.laterSlot });
  const perHand = h('input', { type: 'checkbox', checked: e.perHand });
  const perSide = h('input', { type: 'checkbox', checked: e.perSide });
  const aliases = h('input', { type: 'text', value: e.aliases.join(', '), placeholder: 'Other names in your history, comma separated' });
  // A tracker started before goalDays existed sends only the checkpoints with a goal.
  const goals = (v.goalDays ?? v.checkpoints).map((c) => [c, h('input', { type: 'number', value: c.weight, step: e.step, min: 0, class: 'num-in', 'aria-label': `Goal at ${c.label}` })]);
  const save = oneAtATime(async () => {
    try {
      await api(`/training/exercises/${e.id}`, {
        method: 'PATCH',
        body: {
          sets: Number(sets.value), repMin: Number(lo.value), repMax: Number(hi.value), step: Number(step.value), laterSlot: later.checked, perHand: perHand.checked, perSide: perSide.checked,
          aliases: aliases.value.split(',').map((a) => a.trim()).filter(Boolean),
          goals: goals.map(([c, input]) => ({ day: c.day, weight: input.value === '' ? null : Number(input.value) })),
        },
      });
      say('Plan saved');
      await render();
    } catch (error) {
      handle(error);
    }
  });
  return card('Edit in the plan', null,
    h('div', { class: 'row', style: { alignItems: 'flex-end' } }, setsF, loF, hiF, stepF, h('label', { class: 'check' }, later, ' Later slot'), h('label', { class: 'check' }, perHand, ' Per hand'), h('label', { class: 'check' }, perSide, ' Per side')),
    h('label', { class: 'field', style: { marginTop: '10px' } }, h('span', {}, 'Also called'), aliases),
    h('div', { class: 'table-wrap', style: { marginTop: '10px' } }, h('table', { class: 'plan-table goal-table' },
      h('thead', {}, h('tr', {}, goals.map(([c]) => h('th', {}, c.label)))),
      h('tbody', {}, h('tr', {}, goals.map(([, input]) => h('td', {}, input)))))),
    h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'btn primary', onclick: save }, 'Save')),
  );
}

// ------------------------------------------------------------------ heart and calories
// From the Fitbit band through Google Health (googleHealth.ts, uiHeart.ts): time in heart-rate
// zones 1–5 (a share of your max heart rate, heartZones.ts), calories burned, sessions and sleep.

const ZONE_NAMES = ['Very light', 'Light', 'Moderate', 'Hard', 'Maximum'];
const minText = (s) => `${Math.round(s / 60)} min`;
const zoneTotal = (z) => (z ? z.reduce((a, b) => a + b, 0) : 0);
/** "Zone 3: 133–151 bpm", when there's a max heart rate to work it out from. */
const zoneTitle = (i, max) => {
  const b = max?.zones?.[i];
  return `Zone ${i + 1}, ${ZONE_NAMES[i].toLowerCase()}${b ? `: ${b.min}–${b.max} bpm` : ''}`;
};

function zoneBar(z, max) {
  const label = z.map((s, i) => `Zone ${i + 1} ${minText(s)}`).join(', ');
  return h(
    'div',
    { class: 'zone-bar', role: 'img', 'aria-label': `Time in heart-rate zones: ${label}`, title: label },
    zoneTotal(z) ? z.map((s, i) => (s > 0 ? h('i', { class: `zone-${i + 1}`, style: { flex: `${s} 0 0` }, title: `${zoneTitle(i, max)} · ${minText(s)}` }) : null)) : null,
  );
}

function zoneKey(z, max) {
  return h(
    'div',
    { class: 'zone-key' },
    z.map((s, i) => h('span', { title: zoneTitle(i, max) }, h('i', { class: `zone-${i + 1}` }), `Z${i + 1} `, h('b', {}, minText(s)))),
  );
}

/** A workout's heart rate, zones and calories, under its name on the workout card. */
function heartLine(s) {
  const bits = [s.kcal !== null ? `${kcal(s.kcal)} burned` : null, s.avgHr ? `avg ${Math.round(s.avgHr)} bpm` : null, s.maxHr ? `max ${Math.round(s.maxHr)}` : null].filter(Boolean).join(' · ');
  return h(
    'div',
    { class: 'heart-line' },
    s.zones ? [zoneBar(s.zones), zoneKey(s.zones)] : null,
    h('p', { class: 'hint' }, icon('health'), ' ', bits || 'The band has no heart rate for this time', s.zones ? '' : ' · set your max heart rate in Heart & calories to see zones'),
  );
}

function sessionRow(s, max) {
  const bits = [s.kcal !== null ? `${kcal(s.kcal)}` : null, s.avgHr ? `avg ${Math.round(s.avgHr)} bpm` : null, s.maxHr ? `max ${Math.round(s.maxHr)}` : null].filter(Boolean).join(' · ');
  return h(
    'div',
    { class: 'session-row' },
    h(
      'div',
      { class: 'top' },
      h('div', {}, h('b', { dir: 'auto' }, s.name), s.workoutId === null ? h('span', { class: 'badge', style: { marginLeft: '8px' } }, 'band only') : null, h('div', { class: 'hint' }, `${span(s.start, s.end)} · ${minText((s.end - s.start) / 1000)}`)),
      h('div', { class: 'hint' }, bits || 'no heart rate'),
    ),
    s.zones ? [zoneBar(s.zones, max), zoneKey(s.zones, max)] : null,
  );
}

function zonesWeekCard(v) {
  // Zone 1 is most of an ordinary day on your feet, so the bars show the training zones, 2 to 5.
  const training = (z) => (z ? z.slice(1).reduce((a, b) => a + b, 0) : 0);
  const max = Math.max(...v.week.map((d) => training(d.zones) / 60), 1);
  const days = v.week.filter((d) => d.zones);
  const week = days.length ? [0, 1, 2, 3, 4].map((i) => days.reduce((s, d) => s + d.zones[i], 0)) : null;
  return card(
    'Zones, last 7 days',
    'Minutes a day in zones 2–5. Zone 1 (everyday moving) is in the totals only.',
    h(
      'div',
      { class: 'cal-week' },
      v.week.map((d) =>
        h(
          'a',
          { class: `cal-day${d.day === v.day ? ' on' : ''}`, href: `#health/${d.day}`, title: d.zones ? `${shortDay(d.day)}: ${d.zones.map((s, i) => `Z${i + 1} ${minText(s)}`).join(', ')}` : `${shortDay(d.day)}: no heart rate` },
          h(
            'div',
            { class: 'cal-bar-box' },
            d.zones ? h('div', { class: 'cal-stack' }, d.zones.map((s, i) => (s > 0 && i > 0 ? h('i', { class: `zone-${i + 1}`, style: { height: `${(s / 60 / max) * 100}%` } }) : null))) : null,
          ),
          h('span', {}, WEEKDAY_SHORT(d.day)),
        ),
      ),
    ),
    week ? zoneKey(week, v.max) : null,
  );
}

function maxHrCard(m) {
  const input = h('input', { type: 'number', min: 100, max: 240, step: 1, value: m.source === 'set' ? m.maxHr : '', placeholder: m.maxHr ? String(m.maxHr) : 'e.g. 192', class: 'num-in', 'aria-label': 'Max heart rate in bpm' });
  const save = oneAtATime(async (value) => {
    try {
      await api('/fitbit/max-hr', { method: 'PUT', body: { maxHr: value } });
      say(value === null ? 'Back to the band’s max heart rate' : 'Max heart rate saved');
      await render();
    } catch (error) {
      handle(error);
    }
  });
  input.addEventListener('keydown', (e) => e.key === 'Enter' && save(numberOf(input)));
  return card(
    'Your zones',
    m.maxHr
      ? m.source === 'set' ? `From your max heart rate, ${m.maxHr} bpm.` : `From the band’s max heart rate, ${m.maxHr} bpm, worked out from your age. Put in yours if you know it.`
      : 'Put in your max heart rate to see zones 1–5. A rough guess is 220 minus your age.',
    m.zones.length
      ? h(
          'ul',
          { class: 'list zone-table' },
          m.zones.map((z, i) => h('li', {}, h('i', { class: `zone-swatch zone-${z.zone}` }), h('div', { class: 'grow' }, h('b', {}, `Zone ${z.zone}`), ` · ${ZONE_NAMES[i]}`, h('span', { class: 'hint' }, ` ${50 + i * 10}–${60 + i * 10}%`)), h('span', { class: 'num' }, `${z.min}–${z.max} bpm`))),
        )
      : null,
    h('div', { class: 'row', style: { marginTop: '10px', gap: '8px' } }, input, h('span', { class: 'hint' }, 'bpm'), h('button', { class: 'btn primary', onclick: () => save(numberOf(input)) }, 'Save'), m.source === 'set' ? h('button', { class: 'btn ghost', onclick: () => save(null) }, 'Use the band’s') : null),
  );
}

function burnedWeekCard(v) {
  const max = Math.max(...v.week.map((d) => Math.max(d.totalKcal ?? 0, d.eatenKcal ?? 0)), 1);
  const known = v.week.filter((d) => d.totalKcal !== null);
  const avg = known.length ? known.reduce((s, d) => s + d.totalKcal, 0) / known.length : null;
  return card(
    'Burned, last 7 days',
    avg !== null ? `${kcal(avg)} a day on average. The dashed line is what you ate.` : 'Nothing from the band this week yet.',
    h(
      'div',
      { class: 'cal-week' },
      v.week.map((d) =>
        h(
          'a',
          { class: `cal-day${d.day === v.day ? ' on' : ''}`, href: `#health/${d.day}`, title: `${shortDay(d.day)}: ${d.totalKcal !== null ? `${kcal(d.totalKcal)} burned` : 'no band data'}${d.eatenKcal !== null ? `, ${kcal(d.eatenKcal)} eaten` : ''}` },
          h(
            'div',
            { class: 'cal-bar-box' },
            d.eatenKcal !== null ? h('div', { class: 'cal-target eaten', style: { bottom: `${(d.eatenKcal / max) * 100}%` } }) : null,
            h('div', { class: 'cal-bar', style: { height: `${((d.totalKcal ?? 0) / max) * 100}%` } }),
          ),
          h('span', {}, WEEKDAY_SHORT(d.day)),
        ),
      ),
    ),
  );
}

// The band's night, stage by stage: a chart of the stages, the figures, and the split.
const SLEEP_ROWS = [
  ['awake', 'Awake'],
  ['rem', 'REM'],
  ['light', 'Light'],
  ['deep', 'Deep'],
];
/** Nights the band only knows as asleep or restless draw on the Light and Awake rows. */
const SLEEP_ROW_OF = { awake: 'awake', restless: 'awake', rem: 'rem', light: 'light', asleep: 'light', deep: 'deep' };
const minutes = (m) => (m === null || m === undefined ? '—' : duration(m * 60_000));

function hypnogram(s) {
  const total = s.end - s.start;
  const at = (t) => `${((t - s.start) / total) * 100}%`;
  // An hour mark on each whole hour the night crosses.
  const hours = [];
  for (let t = new Date(s.start).setMinutes(60, 0, 0); t < s.end; t += 3_600_000) hours.push(t);
  const label = SLEEP_ROWS.map(([k, name]) => `${name} ${minutes(s.stages.filter((x) => SLEEP_ROW_OF[x.stage] === k).reduce((a, x) => a + (x.end - x.start), 0) / 60_000)}`).join(', ');
  return h(
    'div',
    { class: 'hypno', role: 'img', 'aria-label': `Sleep stages from ${span(s.start, s.end)}: ${label}` },
    h(
      'div',
      { class: 'hypno-rows' },
      SLEEP_ROWS.map(([k, name]) =>
        h(
          'div',
          { class: 'hypno-row' },
          h('span', { class: 'hypno-name' }, name),
          h(
            'div',
            { class: 'hypno-track' },
            hours.map((t) => h('i', { class: 'hypno-hour', style: { left: at(t) } })),
            s.stages
              .filter((x) => SLEEP_ROW_OF[x.stage] === k)
              .map((x) => h('i', { class: `hypno-bit sleep-${k}`, style: { left: at(x.start), width: at(s.start + (x.end - x.start)) }, title: `${name} ${span(x.start, x.end)} · ${minutes((x.end - x.start) / 60_000)}` })),
          ),
        ),
      ),
    ),
    h(
      'div',
      { class: 'hypno-axis' },
      h('span', { style: { left: '0' } }, clock(s.start)),
      hours.filter((t) => t - s.start > total * 0.14 && s.end - t > total * 0.14).map((t) => h('span', { class: 'mid', style: { left: at(t) } }, clock(t).replace(':00', ''))),
      h('span', { style: { right: '0' } }, clock(s.end)),
    ),
  );
}

/** Everything the band knows about one night. */
function sleepDetail(s) {
  const inBed = s.inBedMin ?? (s.end - s.start) / 60_000;
  const efficiency = s.asleepMin !== null && inBed > 0 ? Math.round((s.asleepMin / inBed) * 100) : null;
  const stageMin = { deep: s.deepMin, rem: s.remMin, light: s.lightMin, awake: s.awakeMin };
  const known = ['deep', 'rem', 'light', 'awake'].some((k) => stageMin[k] !== null);
  const fact = (label, value, sub) => h('div', { class: 'sleep-fact' }, h('span', { class: 'label' }, label), h('b', {}, value), sub ? h('span', { class: 'sub' }, sub) : null);
  const woke = s.awakenings !== null ? `${s.awakenings} time${s.awakenings === 1 ? '' : 's'}` : '—';
  return h(
    'div',
    { class: 'sleep-detail' },
    s.stages ? hypnogram(s) : null,
    h(
      'div',
      { class: 'sleep-facts' },
      fact('Asleep', minutes(s.asleepMin), span(s.start, s.end)),
      fact('In bed', minutes(inBed), efficiency !== null ? `${efficiency}% of it asleep` : null),
      fact('Fell asleep in', s.toFallAsleepMin !== null ? `${Math.round(s.toFallAsleepMin)} min` : '—', s.afterWakeMin ? `${Math.round(s.afterWakeMin)} min in bed after waking` : null),
      fact('Woke up', woke, s.shortAwakenings ? `+ ${s.shortAwakenings} short stirring${s.shortAwakenings === 1 ? '' : 's'}` : null),
      fact('Heart asleep', s.avgHr !== null ? `${Math.round(s.avgHr)} bpm` : '—', s.lowHr !== null ? `lowest ${Math.round(s.lowHr)} bpm` : 'no heart rate yet'),
    ),
    known
      ? h(
          'ul',
          { class: 'list sleep-split' },
          [['deep', 'Deep'], ['rem', 'REM'], ['light', 'Light'], ['awake', 'Awake']].map(([k, name]) => {
            const m = stageMin[k];
            const share = m !== null && inBed > 0 ? Math.round((m / inBed) * 100) : null;
            return h(
              'li',
              {},
              h('i', { class: `zone-swatch sleep-${k}` }),
              h('span', { class: 'name' }, name),
              h('div', { class: 'sleep-share' }, h('i', { class: `sleep-${k}`, style: { width: `${share ?? 0}%` } })),
              h('span', { class: 'num' }, minutes(m)),
              h('span', { class: 'num hint' }, share !== null ? `${share}%` : ''),
            );
          }),
        )
      : null,
    s.processed ? null : h('p', { class: 'hint' }, 'The band is still working this night out; it may change a little.'),
  );
}

function bandSleepCard(v) {
  if (!v.sleep.length) return null;
  return h(
    'div',
    { class: 'stack' },
    v.sleep.map((s) => card(s.main ? 'Sleep from the band' : 'Nap from the band', s.main ? 'The night you woke from on this day.' : span(s.start, s.end), sleepDetail(s))),
  );
}

function fitbitCard(c) {
  const connect = oneAtATime(async () => {
    try {
      const { url } = await api('/fitbit/connect', { method: 'POST' });
      window.open(url, '_blank');
      say('Sign in in the window that opened, then come back here');
    } catch (error) {
      handle(error);
    }
  });
  const sync = oneAtATime(async () => {
    try {
      say('Bringing in the band’s data…');
      const after = await api('/fitbit/sync', { method: 'POST' });
      say(after.status?.ok === false ? after.status.message : 'Up to date', after.status?.ok === false);
      await render();
    } catch (error) {
      handle(error);
    }
  });
  if (!c.setUp) {
    return card(
      'Connect your Fitbit',
      c.problem ?? 'Heart-rate zones and calories come from your band, through Google Health.',
      h(
        'ol',
        { class: 'steps-list' },
        h('li', {}, 'In Google Cloud Console, make a project and turn on the Google Health API.'),
        h('li', {}, 'On the OAuth consent screen, add your own Google account as a test user.'),
        h('li', {}, 'Create an OAuth client ID of type Desktop app.'),
        h('li', {}, `Save its ID and secret as ${c.file} in رقيب’s data folder (the JSON Google lets you download works as it is).`),
        h('li', {}, 'Come back here and press Connect.'),
      ),
      h('p', { class: 'hint' }, 'Or from a terminal: raqib fitbit connect. The README has the details.'),
    );
  }
  const expires = c.refreshExpiresAt;
  const expiringSoon = expires !== null && expires - Date.now() < 2 * 86_400_000;
  const needsReconnect = !c.connected || c.status?.reconnect || (expires !== null && expires < Date.now());
  return card(
    'Fitbit',
    needsReconnect ? (c.connected ? 'The sign-in has run out: connect again.' : 'Set up: sign in once to start bringing data in.') : c.status ? `${c.status.ok ? 'Last synced' : 'Sync failed'} ${new Date(c.status.at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Connected: the first sync runs shortly.',
    c.status && !c.status.ok && !needsReconnect ? h('p', { class: 'hint', style: { color: 'var(--danger)' } }, c.status.message) : null,
    expires !== null && !needsReconnect ? h('p', { class: 'hint', style: expiringSoon ? { color: 'var(--dawn-ink)' } : {} }, `The sign-in runs out ${new Date(expires).toLocaleString('en-GB', { weekday: 'long', hour: '2-digit', minute: '2-digit' })}, since the Google project is in Testing. Publishing it keeps the sign-in.`) : null,
    h('div', { class: 'row', style: { marginTop: '10px', gap: '8px' } }, needsReconnect || expiringSoon ? h('button', { class: 'btn primary', onclick: connect }, 'Connect') : null, !needsReconnect ? h('button', { class: 'btn', onclick: sync }, 'Sync now') : null),
  );
}

async function heartView(key) {
  const v = await api(`/fitbit?date=${key}`);
  const c = v.connection;
  if (!c.setUp || (!c.connected && !v.week.some((d) => d.totalKcal !== null))) return h('div', { class: 'grid cols-2' }, h('div', { class: 'stack' }, fitbitCard(c), maxHrCard(v.max)));
  const t = v.today;
  const above = (z) => (z ? Math.round((z[1] + z[2] + z[3] + z[4]) / 60) : null);
  const weekMin = v.week.reduce((s, d) => s + (above(d.zones) ?? 0), 0);
  const eaten = v.week.find((d) => d.day === key)?.eatenKcal ?? null;
  return [
    h(
      'div',
      { class: 'stats' },
      stat('Burned', t?.totalKcal != null ? kcal(t.totalKcal) : '—', t?.totalKcal != null ? [t.activeKcal != null ? `${kcal(t.activeKcal)} active` : '', eaten !== null ? ` · ate ${kcal(eaten)}` : ''] : 'nothing from the band'),
      stat('Zone 2 and up', t?.zones ? `${above(t.zones)} min` : '—', v.max.maxHr ? `${weekMin} min in 7 days` : 'set your max heart rate'),
      stat('Resting heart', t?.restingHr != null ? `${Math.round(t.restingHr)} bpm` : '—', t?.hrvMs != null ? `HRV ${Math.round(t.hrvMs)} ms` : 'HRV not in yet'),
      stat('Steps', t?.steps != null ? t.steps.toLocaleString('en-GB') : '—', key === today() ? 'so far today' : 'that day'),
    ),
    h(
      'div',
      { class: 'grid cols-2' },
      h(
        'div',
        { class: 'stack' },
        card(
          'Sessions',
          'Your time in each zone, for workouts you logged and what the band recorded.',
          v.sessions.length ? v.sessions.map((s) => sessionRow(s, v.max)) : h('p', { class: 'empty' }, 'No sessions on this day.'),
          v.missingTimes?.map((w) => h('div', { class: 'row missing-time' },
            h('div', { class: 'grow' }, h('strong', {}, w.name),
              h('div', { class: 'hint' }, w.source === 'manual' ? 'Add a time to match heart readings.' : 'Update timing in the source app.')),
            timingButton(w))),
        ),
        t?.zones ? card('Zones on this day', 'All the time your heart was in a zone, in and out of workouts.', zoneBar(t.zones, v.max), zoneKey(t.zones, v.max)) : null,
        bandSleepCard(v),
      ),
      h('div', { class: 'stack' }, zonesWeekCard(v), maxHrCard(v.max), burnedWeekCard(v), fitbitCard(c)),
    ),
  ];
}

let healthTab = (() => {
  try {
    return localStorage.getItem('raqib.healthTab') === 'exercise' ? 'exercise' : 'food';
  } catch {
    return 'food';
  }
})();

async function healthPage(date) {
  const key = date && date <= today() ? date : today();
  setTopnav(key, '#health');
  const tab = healthTab;
  const tabs = h(
    'div',
    { class: 'seg', role: 'tablist', 'aria-label': 'Health' },
    [['food', 'Food and weight'], ['exercise', 'Exercise']].map(([t, name]) =>
      h('button', {
        type: 'button',
        role: 'tab',
        class: t === tab ? 'on' : '',
        'aria-selected': String(t === tab),
        onclick: () => {
          healthTab = t;
          syncHealthRoute();
          try {
            localStorage.setItem('raqib.healthTab', t);
          } catch {}
          render();
        },
      }, name),
    ),
  );
  const head = h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'Health'), h('p', {}, key === today() ? `Today, ${longDate(key)}` : longDate(key))), tabs);
  if (tab === 'exercise' && exerciseView !== 'log') {
    const body =
      exerciseView === 'plan' ? await trainingPlan()
      : exerciseView === 'plans' ? await trainingPlans()
      : exerciseView === 'progress' ? await trainingProgress(key)
      : exerciseView === 'strength' ? await trainingStrength(key)
      : exerciseView === 'heart' ? await heartView(key)
      : await trainingToday(key);
    return [head, exerciseViewTabs(), body];
  }
  if (tab === 'exercise') {
    const v = await api(`/exercise?date=${key}`);
    return [
      head,
      exerciseViewTabs(),
      h('datalist', { id: 'exercise-names' }, v.recent.map((name) => h('option', { value: name }))),
      exerciseStats(v),
      h(
        'div',
        { class: 'grid cols-2' },
        h('div', { class: 'stack' }, v.workouts.map((w) => workoutCard(w, v)), newWorkoutCard(v, key)),
        h('div', { class: 'stack' }, trainingWeekCard(v), recordsCard(v), importCard()),
      ),
    ];
  }
  const v = await api(`/health?date=${key}`);
  return [
    head,
    healthStats(v, key),
    h(
      'div',
      { class: 'grid cols-2' },
      h('div', { class: 'stack' }, foodCard(v, key)),
      h('div', { class: 'stack' }, weightCard(v, key), caloriesWeekCard(v), targetsCard(v)),
    ),
  ];
}

// ------------------------------------------------------------------ proposed plan
// A plan for a week that Claude proposed (raqib propose): aims for the week, and for each
// day its aims and blocks. You look it over here and apply the days you take; nothing
// changes on your days before that.

/** Categories that count as focused time in a plan. */
const PLAN_FOCUS = new Set(['work', 'learning', 'debate', 'study', 'focus']);
const PP_HOUR = 32;

function weekSpan(monday) {
  const a = new Date(parseDay(monday));
  const b = new Date(parseDay(shiftDay(monday, 6)));
  const month = (d) => d.toLocaleDateString('en-GB', { month: 'long' });
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${month(b)}` : `${a.getDate()} ${month(a)} – ${b.getDate()} ${month(b)}`;
}

/** How a block is drawn: screen categories in their colour, things you'd log as soft notes, no category as plain. */
function blockStyle(category) {
  if (category === 'focus') return { cls: 'fill', color: 'var(--accent)' };
  if (COLORS[category]) return { cls: 'fill', color: COLORS[category] };
  return { cls: category ? 'lg' : 'nt', color: null };
}

function planSwitch(checked, onchange, label, key) {
  return h('label', { class: 'switch', title: label }, h('input', { type: 'checkbox', checked, onchange, 'aria-label': label, 'data-k': key }), h('span', { class: 'knob' }));
}

/** "This week", "Next week", or the week's dates, for a proposal's tab. */
function proposalWeekName(week) {
  const monday = mondayOf(today());
  return week === monday ? 'This week' : week === shiftDay(monday, 7) ? 'Next week' : `Week of ${new Date(parseDay(week)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}

/** The days a proposal covers, as "19–22 November". */
function proposalSpan(p) {
  const first = new Date(parseDay(p.days[0].day));
  const last = new Date(parseDay(p.days[p.days.length - 1].day));
  const month = (d) => d.toLocaleDateString('en-GB', { month: 'long' });
  if (p.days.length === 1) return `${first.getDate()} ${month(first)}`;
  return first.getMonth() === last.getMonth() ? `${first.getDate()}–${last.getDate()} ${month(last)}` : `${first.getDate()} ${month(first)} – ${last.getDate()} ${month(last)}`;
}

/** Back to the proposals list after one is applied or discarded. */
async function afterProposal() {
  if (location.hash === '#proposed') await render();
  else location.hash = '#proposed';
}

async function proposedPage(arg) {
  const data = await api('/proposals');
  if (!data.waiting.length) return proposalEmpty(data.history);
  const p = data.waiting.find((x) => String(x.id) === arg) ?? data.waiting[0];
  const now = today();
  const tabs =
    data.waiting.length > 1
      ? h(
          'nav',
          { class: 'pp-tabs', 'aria-label': 'Proposals waiting' },
          data.waiting.map((x) =>
            h(
              'a',
              { class: `pp-tab${x.id === p.id ? ' on' : ''}`, href: `#proposed/${x.id}`, 'aria-current': x.id === p.id ? 'page' : null },
              h('b', {}, proposalWeekName(x.week)),
              h('span', { class: 'num' }, `${proposalSpan(x)} · ${x.days.length} day${x.days.length === 1 ? '' : 's'}`),
            ),
          ),
        )
      : null;
  const firstOpen = p.days.findIndex((d) => d.day >= now);
  const st = { sel: Math.max(0, firstOpen), off: new Set(p.days.filter((d) => d.day < now).map((d) => d.day)), dropBlocks: new Set(), dropAims: new Set(), dropWeek: new Set() };
  const root = h('div', { class: 'pp' });

  const taken = (d) => !st.off.has(d.day);
  const blockKept = (d, i) => taken(d) && !st.dropBlocks.has(`${d.day}#${i}`);
  const aimOn = (d, a, i) => !st.dropAims.has(`${d.day}#${i}`) && !(a.aim && st.dropWeek.has(a.aim));
  const flip = (set, key) => () => {
    set.has(key) ? set.delete(key) : set.add(key);
    paint();
  };

  const apply = oneAtATime(async () => {
    const days = p.days.filter(taken).map((d) => d.day);
    if (!days.length) return say('Take at least one day', true);
    try {
      const r = await api(`/proposals/${p.id}/apply`, {
        method: 'POST',
        body: { days, dropBlocks: [...st.dropBlocks], dropAims: [...st.dropAims], dropWeekAims: [...st.dropWeek] },
      });
      say(`Applied to ${r.days} day${r.days === 1 ? '' : 's'}: ${r.blocks} blocks, ${r.goals} day aims, ${r.weekAims} week aims`);
      await afterProposal();
    } catch (error) {
      handle(error);
    }
  });
  const discard = oneAtATime(async () => {
    if (!confirm('Discard this proposal? Your days stay as they are.')) return;
    try {
      await api(`/proposals/${p.id}/discard`, { method: 'POST' });
      say('Proposal discarded');
      await afterProposal();
    } catch (error) {
      handle(error);
    }
  });

  function build() {
    const takenDays = p.days.filter(taken);
    const all = p.days.flatMap((d) => d.blocks.map((b, i) => ({ d, b, i })));
    const kept = all.filter(({ d, i }) => blockKept(d, i));
    const focusMs = kept.filter(({ b }) => PLAN_FOCUS.has(b.category)).reduce((n, { b }) => n + b.end - b.start, 0);
    const exercise = kept.filter(({ b }) => b.category === 'exercise' || /\b(gym|train|workout)/i.test(b.label)).length;
    const freeEvenings = takenDays.filter((d) => {
      const from = onDay(d.day, '18:00');
      const until = onDay(d.day, '22:00');
      return !d.blocks.some((b, i) => blockKept(d, i) && b.start < until && b.end > from && b.category !== 'social' && b.category !== 'rest');
    }).length;
    const dayAims = p.days.flatMap((d) => d.aims.map((a, i) => ({ d, a, i })));
    const dayAimsKept = dayAims.filter(({ d, a, i }) => taken(d) && aimOn(d, a, i)).length;
    const weekKept = p.aims.filter((_, i) => !st.dropWeek.has(i + 1)).length;
    const n = takenDays.length;

    const head = h(
      'div',
      { class: 'page-head' },
      h(
        'div',
        {},
        h('div', { class: 'overline', style: { marginBottom: '6px' } }, `Proposed plan · ${proposalWeekName(p.week).toLowerCase()} · waiting for you`),
        h('h1', {}, p.days.length === 7 ? `Your week, ${weekSpan(p.week)}` : `Your days, ${proposalSpan(p)}`),
        h('p', {}, `Proposed on ${longDate(dayKey(p.createdAt))} at ${clock(p.createdAt)} · nothing changes until you apply it`),
      ),
      h(
        'div',
        { class: 'row' },
        h('button', { class: 'btn ghost', onclick: discard }, 'Discard'),
        h('button', { class: 'btn primary', onclick: apply, disabled: n === 0 }, icon('check'), n ? `Apply ${n} day${n === 1 ? '' : 's'}` : 'Nothing to apply'),
      ),
    );

    const weekAims = h(
      'section',
      { class: 'card' },
      h('header', {}, h('div', {}, h('h2', {}, 'Aims for the week'), h('p', { class: 'pp-sub' }, 'What the blocks are for. Switch one off to leave it, and the day aims under it, out of your week.')), h('p', {}, `${weekKept} of ${p.aims.length} week aims · ${dayAimsKept} of ${dayAims.length} day aims`)),
      h(
        'div',
        { class: 'pp-aims' },
        p.aims.map((a, i) => {
          const on = !st.dropWeek.has(i + 1);
          const days = p.days.filter((d) => d.aims.some((x) => x.aim === i + 1)).map((d) => new Date(parseDay(d.day)).toLocaleDateString('en-GB', { weekday: 'short' }));
          return h(
            'div',
            { class: `pp-aim${on ? '' : ' off'}` },
            h('div', { class: 'pp-aim-top' }, h('span', { class: 'pp-n' }, i + 1), planSwitch(on, flip(st.dropWeek, i + 1), `Keep week aim ${i + 1}`, `w${i}`)),
            h('b', { dir: 'auto' }, a.text),
            a.how ? h('span', { class: 'hint', dir: 'auto' }, a.how) : null,
            days.length ? h('span', { class: 'pp-days' }, days.join(' · ')) : null,
          );
        }),
      ),
    );

    const why = p.note || p.basedOn.length
      ? card(
          'Why this shape',
          null,
          p.note ? h('p', { dir: 'auto', style: { margin: '0 0 14px', lineHeight: '21px' } }, p.note) : null,
          p.basedOn.length ? [h('div', { class: 'overline', style: { marginBottom: '8px' } }, 'Built around'), h('div', { class: 'chips' }, p.basedOn.map((b) => h('span', { class: 'badge', dir: 'auto' }, b)))] : null,
        )
      : null;
    const stats = h(
      'div',
      { class: 'stats pp-stats' },
      stat('Focus planned', duration(focusMs), 'Work, study, and debate blocks'),
      stat('Exercise', String(exercise), exercise === 1 ? 'session' : 'sessions'),
      stat('Free evenings', String(freeEvenings), 'Nothing from 18:00 to 22:00', 'dawn'),
      stat('Blocks taken', `${kept.length}/${all.length}`, `over ${n} day${n === 1 ? '' : 's'}`),
    );

    // The grid: one column a day, from the earliest block (06:00 at the latest) to the last.
    const starts = all.map(({ d, b }) => (b.start - parseDay(d.day)) / 3_600_000);
    const ends = all.map(({ d, b }) => (b.end - parseDay(d.day)) / 3_600_000);
    const fromH = Math.min(6, Math.floor(Math.min(24, ...starts)));
    const toH = Math.max(24, Math.ceil(Math.max(0, ...ends)));
    const height = (toH - fromH) * PP_HOUR;
    const y = (d, ms) => ((ms - parseDay(d.day)) / 3_600_000 - fromH) * PP_HOUR;
    const cols = { gridTemplateColumns: `44px repeat(${p.days.length}, minmax(0, 1fr))` };
    const ticks = [];
    for (let hr = Math.ceil(fromH / 2) * 2; hr <= toH; hr += 2) ticks.push(hr);

    const changesOf = (d) => d.removed.length + d.blocks.filter((b) => b.was).length;
    const grid = h(
      'section',
      { class: 'card' },
      h('header', {}, h('div', {}, h('h2', {}, 'The week at a glance'), h('p', { class: 'pp-sub' }, 'Pick a day to see each block and why it’s there. Untick a day to leave it as it is.')), h('p', {}, `${kept.length} of ${all.length} blocks taken`)),
      h(
        'div',
        { class: 'pp-scroll' },
        h(
          'div',
          { class: 'pp-week' },
          h(
            'div',
            { class: 'pp-row', style: cols },
            h('div'),
            p.days.map((d, k) => {
              const past = d.day < now;
              const changes = changesOf(d);
              const date = new Date(parseDay(d.day));
              return h(
                'div',
                {},
                h(
                  'button',
                  { class: `pp-dh${st.sel === k ? ' on' : ''}`, 'aria-pressed': String(st.sel === k), 'data-k': `dh${k}`, onclick: () => ((st.sel = k), paint()) },
                  h('span', { class: 'nm' }, date.toLocaleDateString('en-GB', { weekday: 'short' })),
                  h('span', { class: 'dt num' }, date.getDate()),
                  past ? h('span', { class: 'badge' }, 'Passed') : changes ? h('span', { class: 'badge dawn' }, `${changes} change${changes === 1 ? '' : 's'}`) : d.current ? h('span', { class: 'badge' }, 'No change') : h('span', { class: 'badge accent' }, 'New'),
                ),
                h('label', { class: 'pp-take' }, h('input', { type: 'checkbox', checked: taken(d), disabled: past, 'data-k': `take${k}`, onchange: flip(st.off, d.day) }), 'Take this day'),
                h(
                  'div',
                  { class: 'pp-das' },
                  d.aims.map((a, i) => h('div', { class: `pp-da${taken(d) && aimOn(d, a, i) ? '' : ' off'}` }, h('span', { class: `pp-n sm${a.aim ? '' : ' free'}` }, a.aim ?? ''), h('span', { dir: 'auto' }, a.text))),
                ),
              );
            }),
          ),
          h(
            'div',
            { class: 'pp-row', style: cols },
            h('div', { class: 'pp-axis', style: { height: `${height}px` }, 'aria-hidden': 'true' }, ticks.map((hr) => h('span', { class: 'num', style: { top: `${(hr - fromH) * PP_HOUR}px` } }, pad(hr % 24 === 0 && hr ? 24 : hr % 24)))),
            p.days.map((d, k) =>
              h(
                'div',
                { class: `pp-col${taken(d) ? '' : ' out'}${st.sel === k ? ' sel' : ''}`, style: { height: `${height}px` } },
                d.job ? h('div', { class: 'pp-job', style: { top: `${y(d, d.job.start)}px`, height: `${(d.job.end - d.job.start) / 3_600_000 * PP_HOUR}px` } }, h('span', {}, 'Job')) : null,
                d.blocks.map((b, i) => {
                  const look = blockStyle(b.category);
                  const on = blockKept(d, i);
                  const tall = b.end - b.start >= 75 * 60000;
                  return h(
                    'button',
                    {
                      class: `pp-b ${look.cls}${on ? '' : ' off'}${b.was ? ' chg' : ''}`,
                      style: { top: `${y(d, b.start) + 1}px`, height: `${Math.max(14, (b.end - b.start) / 3_600_000 * PP_HOUR - 2)}px`, ...(look.color ? { '--c': look.color } : {}) },
                      title: `${b.label} · ${span(b.start, b.end)}${b.why ? `\n${b.why}` : ''}`,
                      'aria-label': `${b.label}, ${span(b.start, b.end)}${on ? '' : ', left out'}`,
                      onclick: () => ((st.sel = k), paint()),
                    },
                    h('span', { dir: 'auto' }, b.label),
                    tall ? h('small', { class: 'num' }, span(b.start, b.end)) : null,
                  );
                }),
              ),
            ),
          ),
        ),
      ),
      h(
        'div',
        { class: 'legend pp-legend' },
        h('span', {}, h('i', { class: 'pp-sw', style: { background: 'var(--cat-learning)' } }), 'Focus, in its colour'),
        h('span', {}, h('i', { class: 'pp-sw lg' }), 'Away from the PC'),
        h('span', {}, h('i', { class: 'pp-sw nt' }), 'No category'),
        h('span', {}, h('i', { class: 'pp-sw job' }), 'Job hours'),
        h('span', {}, h('i', { class: 'pp-dot' }), 'Moved from your current plan'),
        h('span', {}, h('i', { class: 'pp-sw out' }), 'Left out'),
      ),
    );

    const d = p.days[st.sel];
    const dKept = d.blocks.filter((_, i) => blockKept(d, i));
    const dMs = dKept.reduce((n, b) => n + b.end - b.start, 0);
    const detail = h(
      'section',
      { class: 'card' },
      h('header', {}, h('div', {}, h('h2', {}, longDate(d.day)), h('p', { class: 'pp-sub' }, !taken(d) ? (d.day < now ? 'This day has passed' : 'Left as it is: tick it to take it') : d.job ? `Job day · ${span(d.job.start, d.job.end)}` : 'Day off')), h('p', {}, taken(d) ? `${dKept.length} blocks · ${duration(dMs)}` : 'Not taken')),
      d.aims.length
        ? h(
            'div',
            { class: 'pp-dai-box' },
            h('div', { class: 'overline' }, 'Aims for this day'),
            d.aims.map((a, i) =>
              h(
                'label',
                { class: `pp-dai${taken(d) && aimOn(d, a, i) ? '' : ' off'}` },
                h('input', { type: 'checkbox', checked: aimOn(d, a, i), disabled: !taken(d) || Boolean(a.aim && st.dropWeek.has(a.aim)), 'data-k': `a${st.sel}-${i}`, onchange: flip(st.dropAims, `${d.day}#${i}`) }),
                h('span', { class: 't', dir: 'auto' }, a.text),
                a.aim ? h('span', { class: 'badge dusk' }, `Week aim ${a.aim}`) : null,
              ),
            ),
            h('span', { class: 'pp-note' }, `They’re added to the day’s goals${d.goals ? ` (it has ${d.goals} already)` : ''}, and the evening log asks how each one went.`),
          )
        : null,
      d.blocks.length
        ? h(
            'div',
            {},
            d.blocks.map((b, i) => {
              const look = blockStyle(b.category);
              const on = blockKept(d, i);
              return h(
                'div',
                { class: `pp-brow${on ? '' : ' off'}` },
                h('span', { class: 'when num' }, span(b.start, b.end), h('small', {}, duration(b.end - b.start))),
                h(
                  'span',
                  { class: 'what' },
                  h('span', { class: 'row', style: { gap: '8px' } }, h('i', { class: `pp-sw ${look.cls === 'fill' ? '' : look.cls}`, style: look.color ? { background: look.color } : {} }), h('b', { dir: 'auto' }, b.label), b.category ? h('span', { class: 'hint' }, planCategoryName(b.category)) : null),
                  b.why ? h('span', { class: 'hint', dir: 'auto' }, b.why) : null,
                  b.was ? h('span', { class: 'pp-was num' }, `Was ${b.was}`) : null,
                ),
                planSwitch(blockKept(d, i) || (!taken(d) && !st.dropBlocks.has(`${d.day}#${i}`)), flip(st.dropBlocks, `${d.day}#${i}`), `Keep ${b.label}`, `b${st.sel}-${i}`),
              );
            }),
          )
        : h('p', { class: 'empty' }, 'No blocks proposed for this day.'),
      d.removed.length && taken(d)
        ? h(
            'div',
            { class: 'pp-removed' },
            h('div', { class: 'overline', style: { marginBottom: '6px' } }, 'Comes off your plan'),
            d.removed.map((r) => h('div', { class: 'row' }, h('b', { class: 'num' }, span(r.start, r.end)), h('span', { dir: 'auto' }, r.label))),
          )
        : null,
    );

    const diff = card(
      'Against what’s planned now',
      null,
      h('p', { class: 'hint', style: { marginBottom: '8px' } }, 'A day you take gets the proposed blocks in place of its current plan.'),
      p.days.map((x) => {
        const keptHere = x.blocks.filter((_, i) => blockKept(x, i));
        const moved = x.blocks.filter((b, i) => b.was && blockKept(x, i)).map((b) => `${b.label} moves to ${span(b.start, b.end)}`);
        const line = !taken(x)
          ? 'Left as it is'
          : x.current === 0
            ? `Nothing planned yet: adds ${keptHere.length} block${keptHere.length === 1 ? '' : 's'}`
            : `Replaces ${x.current} block${x.current === 1 ? '' : 's'} with ${keptHere.length}`;
        const bits = taken(x) ? [...moved, ...x.removed.map((r) => `${r.label} comes off`)] : [];
        return h(
          'div',
          { class: 'pp-drow' },
          h('span', { class: 'd' }, new Date(parseDay(x.day)).toLocaleDateString('en-GB', { weekday: 'short' })),
          h('span', { class: 'c' }, h('span', {}, line), bits.length ? h('span', { class: 'hint', dir: 'auto' }, bits.join(' · ')) : null),
        );
      }),
    );

    const replaced = takenDays.reduce((total, d) => total + d.current, 0);
    const changes = reviewSection(p.week, 'proposal-' + p.id, 'plan', 'Review changes before applying',
      kept.length + ' proposed blocks · ' + replaced + ' existing blocks replaced', diff);
    return [tabs, head, changes, weekAims, h('div', { class: 'grid cols-2 pp-gap' }, why ?? h('div'), stats), grid, detail];
  }

  function paint() {
    const key = document.activeElement?.dataset?.k;
    root.replaceChildren(...build().flat(Infinity).filter(Boolean));
    if (key) root.querySelector(`[data-k="${key}"]`)?.focus();
  }
  paint();
  return root;
}

function proposalEmpty(history) {
  const STATUS_WORD = { applied: 'Applied', discarded: 'Discarded', waiting: 'Waiting' };
  const steps = [
    ['Ask for next week', 'Ask Claude in chat to propose a plan. It reads your job hours, projects and the last few weeks.'],
    ['Look it over here', 'Every block comes with a line on why it’s there. Untick a day or switch off a block or aim you don’t want.'],
    ['Apply the days you take', 'They become the day’s plan and goals on Today and in the evening log. Days you leave out keep what they had.'],
  ];
  return [
    h('div', { class: 'page-head' }, h('div', {}, h('div', { class: 'overline', style: { marginBottom: '6px' } }, 'Proposed plan'), h('h1', {}, 'Nothing waiting to look over'), h('p', {}, 'When a plan for your week is proposed, it lands here first'))),
    h(
      'div',
      { class: 'grid cols-2' },
      card(
        'How a proposal reaches you',
        null,
        h('div', { class: 'pp-steps' }, steps.map(([t, s], i) => h('div', { class: 'pp-step' }, h('span', { class: 'pp-n' }, i + 1), h('div', {}, h('b', {}, t), h('div', { class: 'hint' }, s))))),
        h('div', { class: 'row', style: { marginTop: '16px' } }, h('span', { class: 'badge dusk' }, 'Say in chat'), h('code', {}, 'Propose a plan for next week')),
      ),
      card(
        'Earlier proposals',
        null,
        history.length
          ? h(
              'ul',
              { class: 'list' },
              history.map((x) =>
                h(
                  'li',
                  { class: 'row' },
                  h('b', { class: 'num grow' }, weekSpan(x.week)),
                  h('span', { class: 'hint' }, x.status === 'applied' ? `Applied to ${x.taken} of ${x.days} days` : STATUS_WORD[x.status] ?? x.status),
                  x.status === 'applied' ? h('a', { class: 'btn sm ghost', href: `#week/${x.week}` }, 'Open week') : null,
                ),
              ),
            )
          : h('p', { class: 'empty' }, 'None yet.'),
      ),
    ),
  ];
}

/** The aims you took for a week, to mark as the week goes. */
function weekAimsCard(week) {
  if (!week.aims?.length) return null;
  const call = async (path, options) => {
    try {
      await api(path, options);
      await render();
    } catch (error) {
      handle(error);
    }
  };
  const met = week.aims.filter((a) => a.result === 'met').length;
  return h(
    'div',
    { class: 'grid', style: { marginBottom: '16px' } },
    card(
      'Aims for the week',
      `${met} of ${week.aims.length} met`,
      h(
        'ul',
        { class: 'list' },
        week.aims.map((a, i) =>
          h(
            'li',
            { class: 'goal' },
            h('span', { class: 'pp-n' }, i + 1),
            h('span', { class: 'grow' }, h('span', { dir: 'auto' }, a.text), a.how ? h('span', { class: 'hint', dir: 'auto', style: { display: 'block' } }, a.how) : null),
            h(
              'span',
              { class: 'seg', role: 'group', 'aria-label': `How it went: ${a.text}` },
              RESULTS.map(([value, label]) =>
                h('button', { type: 'button', class: a.result === value ? `on ${value}` : '', 'aria-pressed': String(a.result === value), onclick: () => call(`/week-aims/${a.id}`, { method: 'PATCH', body: { result: a.result === value ? null : value } }) }, label),
              ),
            ),
            h('button', { class: 'icon-btn', title: 'Remove aim', 'aria-label': `Remove ${a.text}`, onclick: () => call(`/week-aims/${a.id}`, { method: 'DELETE' }) }, '×'),
          ),
        ),
      ),
    ),
  );
}

/** A small count on the rail while a proposal waits. */
function proposalBadge() {
  const link = document.querySelector('.nav[data-page="proposed"]');
  if (!link) return;
  api('/proposals')
    .then((data) => {
      link.querySelector('.nav-badge')?.remove();
      const n = data.waiting.length;
      if (n) link.append(h('i', { class: 'nav-badge', 'aria-label': `${n} waiting` }, String(n)));
    })
    .catch(() => {});
}

// ------------------------------------------------------------------ phone

/** The window was opened from a phone (phone.ts), not on the PC. */
const onPhone = !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname) && !location.hostname.endsWith('.localhost');

const MORE_NOTES = {
  proposed: 'A plan waiting for a look',
  projects: 'The longer things, step by step',
  health: 'Food, weight and training',
  reminders: 'Nudges through the day',
  settings: onPhone ? 'Times, job hours' : 'Times, job hours, your phone',
};

/** #more: on a phone, the sections that don't fit in the bottom bar. */
async function morePage() {
  setTopnav(null);
  const links = [...document.querySelectorAll('.sidebar .nav[data-page]')].filter((link) => !link.hidden && !['today', 'morning', 'evening', 'week'].includes(link.dataset.page));
  let waiting = 0;
  try {
    waiting = (await api('/proposals')).waiting.length;
  } catch (error) {
    if (error instanceof SignedOut) throw error;
  }
  return [
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'More'))),
    h(
      'nav',
      { class: 'card more-list', 'aria-label': 'More sections' },
      links.map((link) =>
        h(
          'a',
          { class: 'more-item', href: `#${link.dataset.page}` },
          h('span', { class: 'ic-box' }, icon(link.dataset.icon)),
          h('span', { class: 'grow' }, h('strong', {}, TITLES[link.dataset.page]), h('small', {}, MORE_NOTES[link.dataset.page] ?? '')),
          link.dataset.page === 'proposed' && waiting ? h('span', { class: 'badge dawn' }, `${waiting} waiting`) : icon('right'),
        ),
      ),
    ),
    h(
      'section',
      { class: 'privacy' },
      h('span', { class: 'ic-box' }, icon('shield')),
      h('div', {}, h('h2', {}, 'Recording & connections'), h('p', {}, 'Your journal is stored on the PC. ', h('a', { href: '#settings' }, 'Check recording and sync settings'))),
    ),
  ];
}

/** On a phone that isn't connected yet: type the code the PC shows. */
function phoneSignIn() {
  const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 7, placeholder: '000000', 'aria-label': 'Code from the PC', class: 'pair-code' });
  const name = h('input', { type: 'text', maxlength: 40, placeholder: 'My phone', 'aria-label': 'Name for this phone' });
  const go = oneAtATime(async () => {
    try {
      const response = await fetch('/v1/ui/phone/claim', {
        method: 'POST',
        headers: { 'x-raqib': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ code: code.value, name: name.value }),
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? 'That did not work');
      location.hash = '#today';
      location.reload();
    } catch (error) {
      say(error.message, true);
      code.focus();
    }
  });
  code.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  main.replaceChildren(
    h(
      'div',
      { class: 'signed-out' },
      h('img', { src: '/ui/icon.svg', alt: '', width: 64, height: 64 }),
      h('h1', { style: { margin: '14px 0 8px' } }, 'Connect this phone'),
      h('p', { class: 'hint' }, 'On the PC, open رقيب, go to Settings, and under “On your phone” press Connect a phone. Type the code it shows.'),
      h('label', { class: 'field' }, h('span', {}, 'Code'), code),
      h('label', { class: 'field' }, h('span', {}, 'Name for this phone (optional)'), name),
      h('button', { class: 'btn primary big', onclick: go }, 'Connect'),
    ),
  );
  code.focus();
}

/** Settings on the PC: let phones on your Wi-Fi open the window. */
async function phoneCard() {
  if (onPhone) return null;
  let st;
  try {
    st = await api('/phone');
  } catch (error) {
    if (error instanceof SignedOut) throw error;
    return null; // The demo has no phone access.
  }
  const pairBox = h('div', { class: 'pair-box', hidden: true });
  const showCode = async () => {
    try {
      const p = await api('/phone/pair', { method: 'POST' });
      pairBox.hidden = false;
      pairBox.replaceChildren(
        h('p', { class: 'hint' }, 'On your phone, open this address, then type the code:'),
        ...(p.urls.length ? p.urls.map((u) => h('div', { class: 'pair-url' }, u)) : [h('p', { class: 'hint' }, 'This PC has no address on a home network right now.')]),
        h('div', { class: 'pair-code-show num' }, `${p.code.slice(0, 3)} ${p.code.slice(3)}`),
        h('p', { class: 'hint' }, `Works until ${clock(p.expiresAt)}, once.`),
      );
    } catch (error) {
      handle(error);
    }
  };
  const flip = async (enabled) => {
    try {
      await api('/phone', { method: 'PUT', body: { enabled } });
      say(enabled ? 'Phones on your Wi-Fi can connect now' : 'Phone access is off');
    } catch (error) {
      handle(error);
    }
    await render();
  };
  return card(
    'On your phone',
    st.enabled ? (st.listening ? `Port ${st.port}` : `Port ${st.port} is taken`) : 'Off',
    h(
      'label',
      { class: 'inline' },
      h('span', { class: 'switch' }, h('input', { type: 'checkbox', checked: st.enabled, onchange: (e) => flip(e.target.checked) }), h('span', { class: 'knob' })),
      'Let my phone open رقيب on this Wi-Fi',
    ),
    h('p', { class: 'hint', style: { marginTop: '8px' } }, 'Only phones you connect here, and only from your home network. The phone talks to this PC directly, without encryption, so leave this off on shared Wi-Fi. Windows may ask once whether to allow رقيب on private networks.'),
    st.enabled
      ? [
          st.devices.length
            ? h(
                'ul',
                { class: 'list', style: { marginTop: '12px' } },
                st.devices.map((d) =>
                  h(
                    'li',
                    {},
                    icon('phone'),
                    h('span', { class: 'grow', dir: 'auto' }, h('strong', {}, d.name), h('span', { class: 'hint' }, ` · last here ${d.lastSeen ? `${longDate(dayKey(d.lastSeen))} ${clock(d.lastSeen)}` : 'never'}`)),
                    h('button', {
                      class: 'btn ghost sm danger',
                      onclick: async () => {
                        if (!confirm(`Remove ${d.name}? It will need a new code to connect again.`)) return;
                        try {
                          await api(`/phone/devices/${d.id}`, { method: 'DELETE' });
                          await render();
                        } catch (error) {
                          handle(error);
                        }
                      },
                    }, 'Remove'),
                  ),
                ),
              )
            : null,
          h('div', { class: 'row', style: { marginTop: '12px' } }, h('button', { class: 'btn', onclick: showCode }, icon('plus'), 'Connect a phone')),
          pairBox,
        ]
      : null,
  );
}

// ------------------------------------------------------------------ router

function closeOr(hash) {
  window.close();
  // Only windows opened by a script or a launcher can close themselves.
  setTimeout(() => (location.hash = hash), 150);
}

function handle(error) {
  if (error instanceof SignedOut) showSignedOut();
  else say(error.message ?? String(error), true);
}

function showSignedOut() {
  lastGap = null;
  searchNotes.hidden = true;
  noteJump = null;
  quickAdd.hidden = true;
  document.querySelector('.task-dialog')?.close();
  drafts.clear();
  if (onPhone) return phoneSignIn();
  main.replaceChildren(
    h(
      'div',
      { class: 'signed-out' },
      h('img', { src: '/ui/icon.svg', alt: '', width: 64, height: 64 }),
      h('h1', { style: { margin: '14px 0 8px' } }, 'Open رقيب from your PC'),
      h('p', { class: 'hint' }, 'For your privacy this page only works when رقيب opens it. Use the رقيب shortcut in the Start menu, or run ', h('code', {}, 'npm run raqib -- open'), ' in its folder.'),
    ),
  );
}

const PAGES = { more: morePage, today: todayPage, morning: morningPage, evening: eveningPage, back: backPage, week: weekPage, proposed: proposedPage, projects: projectsPage, health: healthPage, exercise: exercisePage, reminders: remindersPage, settings: settingsPage };
const TITLES = { more: 'More', today: 'Today', morning: 'Morning', evening: 'Evening log', back: 'Welcome back', week: 'Week', proposed: 'Proposed plan', projects: 'Projects', health: 'Health', exercise: 'Exercise', reminders: 'Reminders', settings: 'Settings' };
let rendering = 0;

// The demo profile (raqib demo) shows only the tabs chosen for it; null otherwise.
let demoTabs = null;
const allowed = (page) => !demoTabs || page === 'more' || demoTabs.includes(page === 'exercise' ? 'health' : page);

async function render() {
  const [page = 'today', date, item] = location.hash.replace(/^#/, '').split('/');
  const workout = workoutRoute(location.hash, today());
  if (workout) {
    healthTab = 'exercise';
    exerciseView = 'today';
    trainingDay = workout;
  }
  if (!allowed(PAGES[page] ? page : 'today')) {
    location.replace(`#${demoTabs[0]}`);
    return;
  }
  const view = PAGES[page] ? page : 'today';
  for (const link of document.querySelectorAll('.nav')) link.classList.toggle('active', link.dataset.page === (view === 'exercise' ? 'health' : view));
  const tab = ['today', 'morning', 'evening', 'week'].includes(view) ? view : view === 'back' ? 'today' : 'more';
  for (const link of document.querySelectorAll('.tab')) {
    link.classList.toggle('active', link.dataset.tab === tab);
    if (link.dataset.tab === tab) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (view !== 'today' && view !== 'evening' && view !== 'health') setTopnav(null);
  document.body.classList.toggle('compact', view === 'back');
  document.title = `رقيب · ${TITLES[view]}`;
  const ticket = ++rendering;
  const scroll = window.scrollY;
  try {
    const arg = view === 'back' || view === 'projects' || view === 'exercise' || view === 'proposed' ? date : /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date : undefined;
    const content = await PAGES[view](arg);
    if (ticket !== rendering) return;
    main.replaceChildren(...[content].flat(Infinity).filter((node) => node !== null && node !== undefined && node !== false));
    window.scrollTo(0, scroll);
    if (view === 'exercise' && /^\d+$/.test(item)) {
      document.getElementById('session-' + item)?.scrollIntoView({ block: 'center' });
    }
    if (noteJump?.hash === location.hash) {
      const source = noteJump.kind === 'project' ? 'project-' + noteJump.date : noteJump.kind;
      const target = main.querySelector(`[data-source="${source}"]`);
      noteJump = null;
      if (target && source.startsWith('task-')) revealTask(target);
      else if (target) {
        const section = target.closest('.today-section');
        if (section) section.open = true;
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'center' });
      } else say(source.startsWith('task-') ? 'This task is no longer available.' : 'This note is no longer available.', true);
    } else noteJump = null;
    if (view !== 'today') proposalBadge();
  } catch (error) {
    if (ticket !== rendering) return;
    if (error instanceof SignedOut) showSignedOut();
    else main.replaceChildren(h('p', { class: 'empty' }, `Couldn't load this page: ${error.message}`));
  }
}

window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  render();
});
// Icons for the rail, and the clock in the title bar.
for (const link of document.querySelectorAll('.nav[data-icon]')) link.prepend(icon(link.dataset.icon));
for (const link of document.querySelectorAll('.tab[data-icon]')) link.prepend(h('i', {}, icon(link.dataset.icon)));
document.querySelector('[data-foot] b')?.prepend(icon('shield'));
const tick = () => (document.getElementById('clock').textContent = clock(Date.now()));
tick();
setInterval(tick, 15_000);
// This read-only endpoint never triggers a sync on window open.
setInterval(() => {
  if (!document.hidden && !quickAdd.hidden && !demoTabs) checkPrivacy().catch(handle);
}, 15_000);
// Keep today's data fresh while the window stays open.
setInterval(() => {
  const page = location.hash.replace(/^#/, '').split('/')[0] || 'today';
  if (page === 'reminders') main.querySelector('.rem-page')?.refresh().catch(handle);
  if (page === 'today' && !document.querySelector('dialog[open], .activity-saved, input:focus, select:focus, textarea:focus, .activity-list[open], .gap-card:focus-within, .today-section:focus-within')) render();
}, 60_000);
api('/status')
  .then((status) => {
    quickAdd.hidden = false;
    searchNotes.hidden = false;
    taskNotes = status.taskNotes === true;
    taskTargets = status.taskTargets === true;
    goalTasks = status.goalTasks === true;
    eveningCarry = status.eveningCarry === true;
    captureCategories = status.entryCategories ?? [];
    hasTemplates = status.dayTemplates === true;
    hasFocusSessions = status.focusSessions === true;
    eveningSettings = status.settings?.evening;
    if (!status?.demo) return checkPrivacy();
    demoTabs = status.demo.tabs;
    document.body.classList.add('demo');
    const statusPill = document.querySelector('.topbar .status');
    statusPill.title = 'Fictional data. This demo does not record your activity.';
    showPrivacy({ recording: 'demo', services: [] });
    for (const link of document.querySelectorAll('.nav[data-page]')) link.hidden = !demoTabs.includes(link.dataset.page);
    for (const link of document.querySelectorAll('.tab[data-tab]')) link.hidden = link.dataset.tab !== 'more' && !demoTabs.includes(link.dataset.tab);
    const brand = document.querySelector('.brand');
    if (brand) brand.href = `#${demoTabs[0]}`;
  })
  .catch(() => {})
  .finally(render);

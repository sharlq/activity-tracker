import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answeredToday, currentFocus, focusWindow, focusPattern, formDraft, gapDraft, gapKey, healthRoute, recentChoices, restLeft, sessionChange, targetTaskLink,
  nextOpenGap, pastActivityPeriod, plannedGapChoice, setDraft, splitGap, tabDrafts, targetTaskSuggestion, tickStep, workoutFocus, workoutProgress, workoutRoute,
} from './today.js';

test('task suggestions use the remaining daily amount capped by the project balance', () => {
  const s = { title: 'Read', total: 100, unit: 'pages', done: 70, todayTarget: 20, doneToday: 6 };
  assert.deepEqual(targetTaskSuggestion(s), { text: 'Read · 14 pages', target: 20, doneToday: 6, amount: '14 pages' });
  assert.equal(targetTaskSuggestion(s, 40, 0).text, 'Read · 30 pages');
  assert.equal(targetTaskSuggestion(s, 3, 0).text, 'Read · 3 pages');
  assert.equal(targetTaskSuggestion(s, 3, 3), null);
  assert.equal(targetTaskSuggestion({ ...s, done: 100 }), null);
  assert.equal(targetTaskSuggestion({ ...s, todayTarget: null }).text, 'Read');
  assert.equal(targetTaskSuggestion({ ...s, todayTarget: null }).amount, '30 pages');
});

test('checkbox suggestions keep the title and skip completed items', () => {
  const item = { title: 'Pack', total: null, done: 0, todayTarget: 1, doneToday: 0 };
  assert.equal(targetTaskSuggestion(item).text, 'Pack');
  assert.equal(targetTaskSuggestion({ ...item, done: 1 }), null);
});

test('Later skips a growing gap, wraps around and leaves the draft and original gap count alone', () => {
  const drafts = tabDrafts(() => null, 'test');
  const day = { date: '2026-12-21', gaps: [{ start: 1, end: 5 }, { start: 7, end: 10 }] };
  const [first, second] = day.gaps;
  const key = gapKey(day, second);
  drafts.write(key, { label: 'Walk' });
  drafts.write('later:' + key, true);
  second.end = 14;
  assert.equal(nextOpenGap(day, second.start, drafts), first);
  drafts.write('later:' + gapKey(day, first), true);
  assert.equal(nextOpenGap(day, 0, drafts), undefined);
  drafts.write('later:' + key, null);
  assert.equal(nextOpenGap(day, 0, drafts), second);
  assert.equal(drafts.get(key).label, 'Walk');
  assert.equal(day.gaps.length, 2);
});

test('past activities use local dates and can end just after midnight', () => {
  const now = new Date(2026, 10, 11, 0, 30).getTime();
  assert.deepEqual(pastActivityPeriod('2026-11-10', '23:30', '00:30', now), {
    start: new Date(2026, 10, 10, 23, 30).getTime(), end: now, overnight: true,
  });
  assert.equal(pastActivityPeriod('2026-11-11', '00:15', '00:25', now).overnight, false);
  for (const [from, until] of [['', '00:10'], ['00:05', '00:05'], ['00:25', '00:31'], ['00:25', '00:05']]) {
    assert.ok(pastActivityPeriod('2026-11-11', from, until, now).error);
  }
});

test('timeline labels fit the available lane width at full day and after zooming', () => {
  const hour = 3600000;
  assert.equal(tickStep(24 * hour, 800), 3 * hour);
  assert.equal(tickStep(24 * hour, 210), 6 * hour);
  assert.equal(tickStep(hour, 210), hour / 4);
  for (const width of [148, 190, 210, 260, 400, 800]) {
    for (const span of [hour / 2, hour, 4 * hour, 23 * hour, 24 * hour, 25 * hour]) {
      assert.ok(tickStep(span, width) * width / span >= 42);
    }
  }
});

test('a project is reviewed by a note, a skip or progress, including after undoing a skip', () => {
  const project = { today: null, subtasks: [{ doneToday: 0 }] };
  assert.equal(answeredToday(project), false);
  project.today = { skipped: true };
  assert.equal(answeredToday(project), true);
  project.today.skipped = false;
  assert.equal(answeredToday(project), false);
  project.today.note = 'Read chapter one';
  assert.equal(answeredToday(project), true);
  project.today = null;
  project.subtasks[0].doneToday = 1;
  assert.equal(answeredToday(project), true);
});

test('workout links survive refresh and release the selected tab when leaving the workout', () => {
  const today = '2026-12-18';
  const selected = { date: today, id: 3 };
  const link = healthRoute('#health', today, selected, true);
  assert.equal(link, '#health/2026-12-18/3');
  assert.deepEqual(workoutRoute(link, today), selected);
  assert.equal(healthRoute(link, today, { date: today, id: 4 }, true), '#health/2026-12-18/4');
  const log = healthRoute(link, today, selected, false);
  assert.equal(log, '#health/2026-12-18');
  assert.equal(workoutRoute(log, today), null);
  assert.equal(healthRoute(log, today, selected, true), link);
  assert.equal(healthRoute(link, today, null, true), log);
});

test('a workout selector stays on its date and ignores invalid links and unrelated pages', () => {
  const today = '2026-12-18';
  const past = '#health/2026-12-17/3';
  const previous = workoutRoute(past, today);
  assert.deepEqual(previous, { date: '2026-12-17', id: 3 });
  assert.equal(healthRoute('#health', today, previous, true), '#health');
  for (const hash of ['#health/2026-12-19/1', '#exercise/1/3', '#health/2026-12-17/0', past + 'x', past + '/1']) {
    assert.equal(workoutRoute(hash, today), null);
  }
});

test('the recap compares shared sets and distinguishes a load change from a rep change', () => {
  const prior = { weight: 20, reps: [9, 8, 8] };
  assert.equal(sessionChange(prior, null), null);
  assert.equal(sessionChange({ weight: 21.25, reps: [6] }, prior), '+1.25 kg');
  assert.equal(sessionChange({ weight: 20, reps: [10] }, prior), '+1 rep · first set');
  assert.equal(sessionChange({ weight: 20, reps: [9, 7, 7, 8] }, prior), '-2 reps · first 3 sets');
});

test('focus advances past completed and skipped lifts, wraps around, and allows a manual resume', () => {
  const [first, second, third, fourth] = [1, 2, 3, 4].map((id) => ({
    state: { exercise: { id }, suggestion: { sets: id === 2 ? 4 : 3 } }, logged: Array(id < 3 ? 3 : 0),
  }));
  const list = [first, second, third, fourth];
  assert.equal(workoutFocus(list).current, second);
  const afterSkip = workoutFocus(list, { skipped: [2, 1, 77] });
  assert.deepEqual(afterSkip, { current: third, next: fourth, deferred: [2] });
  assert.equal(workoutFocus(list, { active: 4, skipped: [2] }).next, third);
  assert.equal(workoutFocus(list, { skipped: [2, 3, 4] }).current, undefined);
  assert.equal(workoutFocus(list, { active: 2, skipped: [3, 4] }).current, second);
  assert.equal(workoutFocus(list, { active: 1 }).current, first);
  assert.equal(workoutProgress(list).remaining, 7);
});

test('rest is measured against a deadline, including after a suspended tab wakes', () => {
  assert.equal(restLeft(91000, 1000), 90);
  assert.equal(restLeft(91000, 90999), 1);
  assert.equal(restLeft(91000, 91000), 0);
  assert.equal(restLeft(91000, 240000), 0);
});

test('adjusted targets count remaining sets, including after extra sets and undo', () => {
  const exercise = (sets, count) => ({ state: { exercise: { sets: 3 }, suggestion: { sets } }, logged: Array(count) });
  const exercises = [exercise(3, 5), exercise(4, 3), exercise(5, 5)];
  assert.deepEqual(workoutProgress(exercises), { completed: 11, target: 12, remaining: 1 });
  exercises[1].logged.push({});
  assert.equal(workoutProgress(exercises).remaining, 0);
  exercises[2].logged.pop();
  assert.equal(workoutProgress(exercises).remaining, 1);
});

test('a set draft survives navigation and retries without carrying over to a different day, exercise or slot', () => {
  const items = new Map();
  const storage = () => ({ getItem: (key) => items.get(key), setItem: (key, value) => items.set(key, value), removeItem: (key) => items.delete(key) });
  const open = (date = '2026-11-10', plan = 1, exercise = 2, logged = []) => setDraft(tabDrafts(storage, 'drafts'), date, plan, exercise, logged);
  open().edit('21.5', 9);
  assert.equal(open().initial.weight, '21.5');
  assert.equal(open().initial.reps, 9);
  assert.equal(open('2026-11-09').initial, null);
  assert.equal(open(undefined, 3).initial, null);
  assert.equal(open(undefined, 1, 3).initial, null);
  assert.equal(open(undefined, 1, 2, [{ id: 1 }]).initial, null);
  const id = open().submit('21.5', 9);
  assert.equal(open().submit('21.5', 9), id);
  const edited = open().submit('21.5', 10);
  assert.notEqual(edited, id);
  open().saved(id);
  assert.equal(open().initial.reps, 10);
  open().saved(edited);
  assert.equal(open().initial, null);
});

const day = {
  date: '2026-12-18', now: 10,
  tasks: [{ id: 1, doneAt: 5 }, { id: 2, doneAt: null }, { id: 3, doneAt: null }],
  plan: [{ start: 5, end: 10 }, { start: 10, end: 15 }, { start: 20, end: 30 }],
};

test('a gap can suggest one planned activity without guessing between conflicting blocks', () => {
  const gap = { start: 100, end: 200 };
  const gym = { label: 'Gym', start: 120, end: 210 };
  assert.equal(plannedGapChoice([gym], gap), gym);
  assert.equal(plannedGapChoice([{ ...gym, start: 121 }], gap), null);
  assert.equal(plannedGapChoice([gym, { ...gym, label: 'Work' }], gap), null);
  assert.equal(plannedGapChoice([], gap), null);
});

test('a deferred or forwarded priority is excluded from the active list', () => {
  const tasks = [{ id: 1, doneAt: null, later: true }, { id: 2, doneAt: null, forwarded: '2026-12-19' }, { id: 3, doneAt: null }];
  const focus = currentFocus({ ...day, tasks }, { day: day.date, id: 2 });
  assert.equal(focus.task.id, 3);
  assert.equal(focus.left, 1);
  assert.equal(focus.pinned, false);
});

test('a suggested timer fits before the next transition and respects running blocks', () => {
  const min = 60000;
  const plan = [{ start: 0, end: 45 * min }, { start: 18 * min, end: 32 * min }];
  assert.deepEqual(focusWindow([], 0), { minutes: 25, until: null });
  assert.deepEqual(focusWindow(plan, 3000), { minutes: 17, until: 18 * min });
  assert.equal(focusWindow(plan, 18 * min - 1).minutes, 0);
  assert.equal(focusWindow(plan, 18 * min).minutes, 14);
  assert.equal(focusWindow(plan, 45 * min).minutes, 25);
});

test('weekly focus suggestions use distinct observed days and skip missing days', () => {
  const d = { past: true, activeMs: 100, focusByHour: [0, 10, 20] };
  const result = focusPattern([d, d, { ...d, past: false }, { ...d, activeMs: 0 }]);
  assert.equal(result.start, 1);
  assert.equal(result.count, 2);
  assert.equal(result.best, 60);
  assert.equal(focusPattern([]).count, 0);
});

test('the priority is an open task on its own day', () => {
  const pin = { day: day.date, id: 3 };
  assert.equal(currentFocus(day, pin).task.id, 3);
  for (const stale of [null, { ...pin, day: '2026-12-17' }, { ...pin, id: 1 }, { ...pin, id: 9 }]) {
    const focus = currentFocus(day, stale);
    assert.equal(focus.pinned, false);
    assert.equal(focus.task.id, 2);
    assert.equal(focus.left, 2);
  }
  assert.equal(currentFocus({ ...day, tasks: [] }, pin).task, undefined);
});

test('the schedule changes at exact boundaries and leaves free time free', () => {
  assert.equal(currentFocus(day).active, day.plan[1]);
  assert.equal(currentFocus(day).next, day.plan[2]);
  assert.equal(currentFocus({ ...day, now: 15 }).active, undefined);
  assert.equal(currentFocus({ ...day, now: 30 }).next, undefined);
});

test('the next fixed commitment stays visible beyond flexible blocks and advances at its start', () => {
  const first = { start: 35, end: 40, fixed: true };
  const last = { start: 45, end: 50, fixed: true };
  const planned = { ...day, plan: [last, ...day.plan, first, { start: 0, end: 5, fixed: true }] };
  assert.equal(currentFocus(planned).next, day.plan[2]);
  assert.equal(currentFocus(planned).nextFixed, first);
  assert.equal(currentFocus({ ...planned, now: 20 }).next, first);
  assert.equal(currentFocus({ ...planned, now: 35 }).active, first);
  assert.equal(currentFocus({ ...planned, now: 35 }).nextFixed, last);
  assert.equal(currentFocus({ ...planned, now: 50 }).nextFixed, undefined);
  assert.equal(currentFocus(day).nextFixed, undefined);
});

test('target shortcuts prefer today’s pinned open task, then another open link, then a view-only link', () => {
  const [done, open, other] = day.tasks.map((task) => ({ ...task, day: day.date }));
  const links = [done, open, other];
  assert.equal(targetTaskLink(links, { day: day.date, id: other.id }), other);
  assert.equal(targetTaskLink(links, { day: '2026-12-17', id: other.id }), open);
  assert.equal(targetTaskLink(links, done), open);
  assert.equal(targetTaskLink([done]), done);
  assert.equal(targetTaskLink([]), undefined);
});

test('saving one gap retains another draft and a pending task across reloads', () => {
  const storage = new Map();
  const open = () => tabDrafts(() => ({
    getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k),
  }), 'drafts');
  const drafts = open();
  const initial = { start: '13:00', end: '14:00' };
  const first = gapKey(day, { start: 1 });
  const second = gapKey(day, { start: 2, end: 10 });
  drafts.write(first, { label: 'Meal' });
  drafts.write(second, gapDraft('Walk', 'rest', '13:25', '14:00', initial));
  drafts.write('task:' + day.date, 'Send agenda');
  drafts.write(first, null);
  const restored = open();
  assert.equal(restored.get(first), undefined);
  assert.deepEqual(restored.get(gapKey(day, { start: 2, end: 12 })), {
    label: 'Walk', category: 'rest', start: '13:25', end: null,
  });
  assert.equal(restored.get('task:' + day.date), 'Send agenda');
  restored.clear();
  assert.equal(storage.size, 0);
});

test('a split shares one boundary and preserves the exact edges without overlapping adjacent time', () => {
  const gap = { start: 1234, end: 3600567 };
  const lunch = { ...gap, label: 'Lunch', category: 'meal' };
  const walk = { label: 'Walk', category: null };
  const at = 1800000;
  assert.deepEqual(splitGap(gap, lunch, at, walk), [
    { ...lunch, end: at }, { ...walk, start: at, end: gap.end },
  ]);
  for (const bad of [gap.start, gap.end, NaN, 0, gap.end + 1]) assert.equal(splitGap(gap, lunch, bad, walk), null);
  assert.equal(splitGap(gap, { ...lunch, start: 0 }, at, walk), null);
  assert.equal(splitGap(gap, { ...lunch, end: gap.end + 1 }, at, walk), null);
});

test('goals and plan forms survive reload by date, including typing while another save finishes', () => {
  const storage = new Map();
  const open = () => tabDrafts(() => ({
    getItem: (k) => storage.get(k), setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k),
  }), 'drafts');
  const field = (value = '') => Object.assign(new EventTarget(), { value });
  const drafts = open();
  const fields = { label: field(), category: field(), start: field('09:00'), end: field('10:00') };
  const plan = formDraft(drafts, 'plan:2026-12-20', fields);
  fields.label.value = 'Read';
  fields.category.value = 'study';
  fields.start.value = '09:15';
  plan.remember();
  const goal = field();
  const form = formDraft(drafts, 'goal:2026-12-20', { text: goal });
  goal.value = 'Chapter one';
  goal.dispatchEvent(new Event('input'));
  const finish = form.onSuccess();
  goal.value = 'Chapter two';
  goal.dispatchEvent(new Event('input'));
  finish();
  assert.equal(open().get('goal:2026-12-20').text, 'Chapter two');
  assert.equal(open().get('goal:2026-12-21'), undefined);
  const restored = { label: field(), category: field(), start: field('13:00'), end: field('14:00') };
  formDraft(open(), 'plan:2026-12-20', restored);
  assert.deepEqual(Object.values(restored).map((f) => f.value), ['Read', 'study', '09:15', '10:00']);
  plan.onSuccess()();
  assert.equal(open().get('plan:2026-12-20'), undefined);
  assert.equal(open().get('goal:2026-12-20').text, 'Chapter two');
});

test('drafts still work when the browser denies storage', () => {
  const drafts = tabDrafts(() => { throw Error('blocked'); }, 'drafts');
  drafts.write('test', 'Walk');
  assert.equal(drafts.get('test'), 'Walk');
});

test('recent categories come first without changing the full quick list', () => {
  const choices = [['Sleep', 'sleep'], ['Meal', 'meal'], ['Rest', 'rest']];
  const entries = [{ category: 'rest', end: 3 }, { category: 'meal', end: 1 }, { category: 'rest', end: 2 }];
  assert.deepEqual(recentChoices(choices, entries), [choices[2], choices[1], choices[0]]);
});

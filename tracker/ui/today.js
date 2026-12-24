// An earlier Until time means the following morning. Use calendar arithmetic
// so a clock change never silently shifts a nonexistent time into another hour.
export function pastActivityPeriod(day, from, until, now) {
  if (!day || !from || !until) return { error: 'Choose a date and both times.' };
  if (from === until) return { error: 'Choose different start and end times.' };
  const start = new Date(day + 'T' + from);
  const end = new Date(start);
  const overnight = until < from;
  if (overnight) end.setDate(end.getDate() + 1);
  const [hours, minutes] = until.split(':').map(Number);
  end.setHours(hours, minutes, 0, 0);
  const matches = (d, time) => d.getHours() === Number(time.slice(0, 2)) && d.getMinutes() === Number(time.slice(3));
  if (!matches(start, from) || !matches(end, until) || end <= start) return { error: 'Check the local times for this date.' };
  if (end.getTime() > now) return { error: overnight ? 'This would end the next day, in the future.' : 'Choose an activity that has already ended.' };
  return { start: start.getTime(), end: end.getTime(), overnight };
}

// Keep the daily priority local to this browser. Only the task id and date persist.
export const actionable = (task) => task.doneAt === null && !task.forwarded && !task.later;

export function currentFocus(day, pin) {
  const open = day.tasks.filter(actionable);
  const pinned = day.date === pin?.day && open.find((t) => t.id === pin.id);
  const active = day.plan.find((b) => b.start <= day.now && day.now < b.end);
  const upcoming = day.plan.filter((b) => b.start > day.now).sort((a, b) => a.start - b.start);
  return { task: pinned || open[0], pinned: Boolean(pinned), left: open.length, active,
    next: upcoming[0], nextFixed: upcoming.find((b) => b.fixed) };
}

// Recommend a timer that ends before the next transition, even for an overlapping plan.
export function focusWindow(plan, now) {
  const boundary = Math.min(...plan.filter(b => b.end > now).map(b => b.start > now ? b.start : b.end));
  const available = Math.floor((boundary - now) / 60000);
  return { minutes: Math.min(25, available), until: Number.isFinite(boundary) ? boundary : null };
}

export function focusPattern(days) {
  const used = days.filter(d => d.past && d.activeMs > 0);
  const byHour = Array.from({ length: 24 }, (_, h) => used.reduce((sum, d) => sum + (d.focusByHour[h] ?? 0), 0));
  const windows = byHour.slice(0, 23).map((ms, h) => ms + byHour[h + 1]);
  const best = Math.max(...windows);
  const start = windows.indexOf(best);
  const count = used.filter(d => d.focusByHour[start] || d.focusByHour[start + 1]).length;
  return { byHour, start, best, count, days: used.length };
}

// Quick Add can link several tasks to one target. View and pin the same one.
export function targetTaskLink(links, pin) {
  const open = links.filter((link) => link.doneAt === null);
  return open.find((link) => link.day === pin?.day && link.id === pin.id) ?? open[0] ?? links[0];
}

// A live gap can grow between refreshes. Restore only explicit edits to its times.
export function gapKey(day, gap) {
  return `gap:${day.date}:${gap.start}`;
}

// Later is a tab preference. Keep it separate from the draft so an empty
// gap can also be set aside, and let the selection wrap to earlier gaps.
export function nextOpenGap(day, start, drafts) {
  const open = day.gaps.filter((gap) => !drafts.get('later:' + gapKey(day, gap)));
  return open.find((gap) => gap.end > start) ?? open[0];
}

export function recentChoices(choices, entries) {
  const recent = entries.slice().sort((a, b) => b.end - a.end).map((e) => e.category);
  const order = [...new Set([...recent, 'meal', 'exercise', 'rest'])];
  const first = order.map((c) => choices.find((row) => row[1] === c)).filter(Boolean);
  return [...new Set([...first, ...choices])];
}

// A schedule is a suggestion only. Avoid guessing between overlapping blocks.
export function plannedGapChoice(plan, gap) {
  const length = gap.end - gap.start;
  if (length <= 0) return null;
  const matches = plan.filter(block =>
    Math.min(block.end, gap.end) - Math.max(block.start, gap.start) >= 0.8 * length);
  return matches.length === 1 && matches[0].label?.length <= 200 ? matches[0] : null;
}

export function gapDraft(label, category, start, end, initial) {
  return {
    label, category,
    start: start === initial.start ? null : start,
    end: end === initial.end ? null : end,
  };
}

// The second activity starts exactly when the first ends, even when the
// gap's original boundaries include seconds or end at midnight.
export function splitGap(gap, first, at, second) {
  if (!(gap.start <= first.start && first.start < at && at < first.end && first.end <= gap.end)) return null;
  return [{ ...first, end: at }, { start: at, end: first.end, label: second.label, category: second.category }];
}

// Keep new goals and plan blocks separate by date. A late response must
// never clear newer typing in this tab.
export function formDraft(drafts, key, fields) {
  const saved = drafts.get(key);
  const initial = {};
  for (const [name, input] of Object.entries(fields)) {
    initial[name] = input.value;
    if (saved?.[name] !== undefined) input.value = saved[name];
    input.addEventListener('input', remember);
  }
  function remember() {
    const values = Object.fromEntries(Object.entries(fields).map(([name, input]) => [name, input.value]));
    drafts.write(key, Object.keys(values).some((name) => values[name] !== initial[name]) ? values : null);
  }
  return {
    remember,
    onSuccess() {
      const submitted = drafts.get(key);
      return () => {
        if (drafts.get(key) === submitted) drafts.write(key, null);
      };
    },
  };
}

// A daily target can exceed what is left in the entire project. Don't suggest
// more work than either limit, or invent a daily amount for an unplanned item.
export function targetTaskSuggestion(s, target = s.todayTarget, progress = s.doneToday) {
  const doneToday = Math.max(0, progress);
  const remaining = Math.max(0, (s.total ?? 1) - s.done);
  const left = target === null ? remaining : Math.min(remaining, Math.max(0, target - doneToday));
  if (!left) return null;
  const amount = s.total === null ? '' : String(left) + (s.unit ? ' ' + s.unit : '');
  const text = amount && target !== null ? s.title + ' · ' + amount : s.title;
  return { text, amount, target, doneToday };
}

export function answeredToday(project) {
  return Boolean(project.today?.note || project.today?.skipped || project.subtasks.some((s) => s.doneToday !== 0));
}

// Leave room for HH:MM and a gap between labels even when the chart is
// narrower than the page. The axis and the bars share the same grid column.
export function tickStep(spanMs, width) {
  const intervals = Math.min(9, Math.max(1, Math.floor(width / 42)));
  const minutes = [5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720, 1440];
  return (minutes.find((m) => spanMs <= m * 60000 * intervals) ?? 1440) * 60000;
}

// Only an explicit workout link selects the Exercise tab. Normal Health
// navigation keeps its existing date and the user's chosen tab.
export function workoutRoute(hash, today) {
  const match = /^#health\/(\d{4}-\d{2}-\d{2})\/([1-9]\d*)$/.exec(hash);
  if (!match || match[1] > today || !Number.isSafeInteger(Number(match[2]))) return null;
  return { date: match[1], id: Number(match[2]) };
}

export function healthRoute(hash, today, selected, showWorkout) {
  const base = hash.split('/').slice(0, 2).join('/');
  const date = base.split('/')[1] || today;
  return showWorkout && selected?.date === date ? `#health/${date}/${selected.id}` : base;
}

// Extra sets never make up for a missing set of a different exercise.
export function workoutProgress(exercises) {
  let target = 0;
  let completed = 0;
  for (const { state, logged } of exercises) {
    target += state.suggestion.sets;
    completed += Math.min(logged.length, state.suggestion.sets);
  }
  return { completed, target, remaining: target - completed };
}

// Skip only changes the order in this tab. A skipped exercise still counts
// toward the workout and always needs an explicit resume.
export function workoutFocus(exercises, { active, skipped = [] } = {}) {
  const idOf = (x) => x.state.exercise.id;
  const unfinished = exercises.filter((x) => x.logged.length < x.state.suggestion.sets);
  const deferred = unfinished.map(idOf).filter((id) => skipped.includes(id));
  const available = unfinished.filter((x) => !deferred.includes(idOf(x)));
  const current = exercises.find((x) => idOf(x) === active && !deferred.includes(active)) ?? available[0];
  const index = exercises.indexOf(current);
  const next = available.find((x) => exercises.indexOf(x) > index) ?? available.find((x) => x !== current);
  return { current, next, deferred };
}

export function restLeft(until, now) {
  return Math.max(0, Math.ceil((until - now) / 1000));
}

// Compare equal numbers of working sets when the load stayed the same.
export function sessionChange(current, previous) {
  if (!previous) return null;
  const delta = Math.round((current.weight - previous.weight) * 100) / 100;
  if (delta) return `${delta > 0 ? '+' : ''}${delta} kg`;
  const count = Math.min(current.reps.length, previous.reps.length);
  if (!count) return null;
  const sum = (s) => s.reps.slice(0, count).reduce((total, n) => total + n, 0);
  const reps = sum(current) - sum(previous);
  const diff = reps ? `${reps > 0 ? '+' : ''}${reps} ${Math.abs(reps) === 1 ? 'rep' : 'reps'}` : 'Same reps';
  return `${diff} · ${count === 1 ? 'first set' : 'first ' + count + ' sets'}`;
}

// Keep one unfinished set per exercise. A change in the preceding set means
// we're looking at another slot, even after undoing a set and logging again.
export function setDraft(drafts, date, dayId, exerciseId, logged) {
  const key = `set:${date}:${dayId}:${exerciseId}`;
  const slot = `${logged.length}:${logged.at(-1)?.id ?? ''}`;
  const saved = drafts.get(key);
  const initial = saved?.slot === slot ? saved : null;
  return {
    initial,
    edit(weight, reps) {
      drafts.write(key, { slot, weight, reps });
    },
    submit(weight, reps) {
      const current = drafts.get(key);
      if (current?.slot === slot && current.weight === weight && current.reps === reps && current.requestId) return current.requestId;
      const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      drafts.write(key, { slot, weight, reps, requestId });
      return requestId;
    },
    saved(requestId) {
      if (drafts.get(key)?.requestId === requestId) drafts.write(key, null);
    },
  };
}

// Drafts last for this tab only. Keep working in memory if storage is unavailable.
export function tabDrafts(storage, key) {
  const items = new Map();
  try {
    const saved = JSON.parse(storage().getItem(key));
    if (Array.isArray(saved)) for (const [id, value] of saved) items.set(id, value);
  } catch {}
  function persist() {
    try {
      if (items.size) storage().setItem(key, JSON.stringify([...items]));
      else storage().removeItem(key);
    } catch {}
  }
  return {
    get: (id) => items.get(id),
    write(id, value) {
      items.delete(id);
      if (value) items.set(id, value);
      if (items.size > 100) items.delete(items.keys().next().value);
      persist();
    },
    clear() {
      items.clear();
      persist();
    },
  };
}

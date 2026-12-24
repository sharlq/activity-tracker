// رقيب's own records, next to the events in the same database: background audio,
// what you log for the gaps in your day, daily tasks, reminders, and settings.
//
// Its own connection, so the tracker's event writes and these never share a
// transaction. WAL mode lets both write the same file one after the other.
import { createHash, randomBytes } from 'node:crypto';
import Database from 'better-sqlite3';
import type { ReminderSchedule } from './planner.ts';
import { DEFAULT_SETTINGS, dayKey, mergeSettings, parseSchedule } from './planner.ts';
import type { NewProjectPlan, PlannedSubtask, Replan } from './projectPlan.ts';
import type { Progress, Project, ProjectDay, ProjectOverview, ProjectStatus, Subtask, Target } from './projects.ts';
import { addDays, overview } from './projects.ts';
import { suggestTargets, type PaceBudget } from './targetPace.ts';
import type { ScreenSource } from './screens.ts';
import type { Experiment } from './report/week.ts';
import { applySetFix, dayShift, fixesFrom, nextPcId, queueFix, SET_FIXES_KEY } from './setFixes.ts';
import type { FixableSet, FixedSet, SetFix } from './setFixes.ts';
import { migrate } from './store.ts';
import type { BodyGoal, CheckpointDay, PlanDay, PlanExercise, TrainingSet, WeighIn } from './trainingTypes.ts';
import type { ApplyChoice, Proposal, ProposalStatus, WeekProposal } from './weekPlan.ts';
import { blockTimes } from './weekPlan.ts';
import { WearableStore } from './wearable.ts';
export type { BodyGoal, CheckpointDay, PlanDay, PlanExercise, TrainingSet, TrainingSource, WeighIn } from './trainingTypes.ts';

export interface AudioSource {
  processName: string;
  exePath: string | null;
  /** What's playing, when the app shows it (Spotify's window title, a tab's title). */
  title: string | null;
  /** For browser tabs reported by the extension. */
  domain: string | null;
}

export interface AudioEvent {
  id: number;
  start: number;
  end: number;
  source: AudioSource;
}

/** The window on top of one of the screens that didn't have the focus. */
export interface ScreenEvent {
  id: number;
  start: number;
  end: number;
  source: ScreenSource;
}

export interface Entry {
  id: number;
  start: number;
  end: number;
  label: string;
  category: string | null;
}

interface QuickNote {
  id: number;
  day: string;
  kind: 'idea' | 'note';
  text: string;
  created: number;
  reviewed: number;
}

export interface TaskTarget {
  linkId: number;
  subtaskId: number;
  projectId: number;
  project: string;
  status: ProjectStatus;
  title: string;
  unit: string | null;
  total: number | null;
  done: number;
  doneToday: number;
  todayTarget: number | null;
  /** Null until asked, zero for task only, positive for confirmed progress. */
  amount: number | null;
  countedDay: string | null;
  countedUnit: string | null;
}

export interface Task {
  id: number;
  /** Local date, YYYY-MM-DD. */
  day: string;
  text: string;
  /** When it was ticked off, or null. */
  doneAt: number | null;
  resumeNote?: string;
  original?: { day: string; id: number };
  moves?: number;
  forwarded?: string;
  later?: boolean;
  target?: TaskTarget;
}

export type CheckinPart = 'morning' | 'evening';

export interface FocusSession {
  id: string;
  taskId: number;
  text: string;
  started: number;
  /** When the timer runs out. Null for an open-ended session. */
  ends: number | null;
  /** When it stops by itself: at `ends`, or OPEN_FOCUS_MS in for an open-ended one. */
  expires: number;
}

/** A forgotten open-ended session would hold back routine prompts for days. As long as the longest timer. */
export const OPEN_FOCUS_MS = 4 * 60 * 60_000;

/** How you felt, 1 (low) to 5 (great), once in the morning and once in the evening. */
export interface Checkin {
  day: string;
  part: CheckinPart;
  mood: number | null;
  energy: number | null;
  note: string | null;
  at: number;
}

export type GoalResult = 'met' | 'partly' | 'missed';

/** Something you want to get done that day, looked back on in the evening. */
export interface Goal {
  id: number;
  day: string;
  text: string;
  result: GoalResult | null;
  taskId?: number;
}

/** A stretch of the day you planned: "09:00–11:00 Study for the exam (study)". */
export interface PlanBlock {
  id: number;
  fixed?: boolean;
  /** The day it's planned for, YYYY-MM-DD. It starts on that day, and may run past midnight. */
  day: string;
  start: number;
  end: number;
  label: string;
  category: string | null;
}

/** An aim for a whole week, taken from a proposed plan. `week` is its Monday. */
export interface WeekAim {
  id: number;
  week: string;
  text: string;
  how: string | null;
  result: GoalResult | null;
}

/** What you wrote looking back on a week. `week` is its Monday. */
export interface Review {
  week: string;
  wentWell: string | null;
  toChange: string | null;
  updatedAt: number;
}

/** What you wrote down that you learned on a day. */
export interface Learning {
  day: string;
  text: string;
  updatedAt: number;
}

export interface Reminder {
  id: number;
  text: string;
  schedule: ReminderSchedule;
  enabled: boolean;
  lastFiredAt: number | null;
  createdAt: number;
}

/** One notification of a reminder: when it was due, when it popped up, and when Done was pressed. */
export interface ReminderFire {
  reminderId: number;
  slot: number;
  shownAt: number;
  doneAt: number | null;
}

export type Meal = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export const MEALS: readonly Meal[] = ['breakfast', 'lunch', 'dinner', 'snack'];

/** Something you ate. Calories and grams are optional: log what you know. */
export interface FoodEntry {
  id: number;
  day: string;
  meal: Meal;
  name: string;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  at: number;
}
export type NewFood = Omit<FoodEntry, 'id' | 'at'>;


type FoodRow = {
  id: number;
  day: string;
  meal: Meal;
  name: string;
  calories: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  created_ms: number;
};
const foodFromRow = (r: FoodRow): FoodEntry => ({
  id: r.id,
  day: r.day,
  meal: r.meal,
  name: r.name,
  calories: r.calories,
  protein: r.protein_g,
  carbs: r.carbs_g,
  fat: r.fat_g,
  at: r.created_ms,
});
type WeighInRow = { day: string; weight_kg: number; body_fat_pct: number | null; waist_cm: number | null; note: string | null; updated_ms: number };
const weighInFromRow = (r: WeighInRow): WeighIn => ({ day: r.day, weight: r.weight_kg, bodyFat: r.body_fat_pct, waist: r.waist_cm, note: r.note, at: r.updated_ms });

export const WORKOUT_KINDS = ['strength', 'run', 'walk', 'cycle', 'swim', 'sport', 'other'] as const;
export type WorkoutKind = (typeof WORKOUT_KINDS)[number];

/** One set: reps at a weight, or a timed or distance set. Anything unknown is null. */
export interface WorkoutSet {
  id: number;
  exercise: string;
  /** Exercises keep the order they were done in. */
  position: number;
  setNo: number;
  reps: number | null;
  weight: number | null;
  rpe: number | null;
  seconds: number | null;
  distance: number | null;
  /** 'outlier' when it looks like a typo (left out of the plan until checked); 'kept' once checked and right. */
  flag?: string | null;
}
export type NewSet = Omit<WorkoutSet, 'id' | 'exercise' | 'position' | 'setNo'>;

export interface Workout {
  id: number;
  day: string;
  start: number | null;
  name: string;
  kind: WorkoutKind;
  minutes: number | null;
  calories: number | null;
  note: string | null;
  /** 'manual', or the app it came from ('caliber'). */
  source: string;
  externalId: string | null;
  /** The plan day it was done as (Upper A), when logged from the plan. */
  planDayId?: number | null;
  finished?: boolean;
  sets: WorkoutSet[];
}
export type NewWorkout = Omit<Workout, 'id' | 'sets' | 'finished'>;
export type WorkoutChange = Partial<Pick<Workout, 'name' | 'kind' | 'minutes' | 'calories' | 'note' | 'start'>>;

/** An exercise's record: the heaviest set, and the last time it was done. */
export interface ExerciseHistory {
  exercise: string;
  best: { weight: number; reps: number | null; day: string } | null;
  lastDay: string;
  lastSets: NewSet[];
  times: number;
}

// Training plan -------------------------------------------------------------


export type PlanExerciseChange = Partial<Omit<PlanExercise, 'id' | 'goals'>>;




type PlanExerciseRow = {
  id: number; day_id: number; position: number; name: string; aliases: string; sets: number; rep_min: number; rep_max: number;
  step_kg: number; later_slot: number; per_hand: number; per_side: number; bodyweight: number; note: string | null; active: number;
};

type WorkoutRow = {
  id: number;
  day: string;
  start_ms: number | null;
  name: string;
  kind: WorkoutKind;
  minutes: number | null;
  calories: number | null;
  note: string | null;
  source: string;
  external_id: string | null;
  plan_day_id?: number | null;
  finished: number;
};
type SetRow = {
  id: number;
  workout_id: number;
  position: number;
  exercise: string;
  set_no: number;
  reps: number | null;
  weight_kg: number | null;
  rpe: number | null;
  seconds: number | null;
  distance_m: number | null;
  flag?: string | null;
};
const setFromRow = (r: SetRow): WorkoutSet => ({
  id: r.id,
  exercise: r.exercise,
  position: r.position,
  setNo: r.set_no,
  reps: r.reps,
  weight: r.weight_kg,
  rpe: r.rpe,
  seconds: r.seconds,
  distance: r.distance_m,
  flag: r.flag ?? null,
});
const plainSet = (s: WorkoutSet): NewSet => ({ reps: s.reps, weight: s.weight, rpe: s.rpe, seconds: s.seconds, distance: s.distance });

type AudioRow = {
  id: number;
  start_ms: number;
  end_ms: number;
  process_name: string;
  exe_path: string | null;
  title: string | null;
  domain: string | null;
};
type ScreenRow = {
  id: number;
  start_ms: number;
  end_ms: number;
  screen: number;
  process_name: string;
  exe_path: string | null;
  title: string | null;
  domain: string | null;
};
type EntryRow = { id: number; start_ms: number; end_ms: number; label: string; category: string | null };
type TaskRow = {
  id: number; day: string; text: string; done_ms: number | null; resume_note: string | null;
  original: number | null; original_day?: string; moves: number; later: number; forwarded?: string;
  target_json?: string | null;
};
const taskSelect = `SELECT t.*, o.day AS original_day, n.day AS forwarded,
  CASE WHEN l.id IS NOT NULL THEN json_object(
    'linkId', l.id, 'subtaskId', s.id, 'projectId', p.id, 'project', p.name, 'status', p.status,
    'title', s.title, 'unit', s.unit, 'total', s.total,
    'done', s.base + COALESCE((SELECT SUM(amount) FROM progress WHERE subtask_id = s.id), 0),
    'doneToday', COALESCE((SELECT SUM(amount) FROM progress WHERE subtask_id = s.id AND day = t.day), 0),
    'todayTarget', (SELECT amount FROM targets WHERE subtask_id = s.id AND day = t.day),
    'amount', l.amount, 'countedDay', l.counted_day, 'countedUnit', l.counted_unit
  ) END AS target_json
  FROM tasks t LEFT JOIN tasks o ON o.id = t.original LEFT JOIN tasks n ON n.from_task = t.id
  LEFT JOIN task_targets l ON l.task_id = t.id LEFT JOIN subtasks s ON s.id = l.subtask_id
  LEFT JOIN projects p ON p.id = s.project_id`;
type ReminderRow = {
  id: number;
  text: string;
  schedule: string;
  enabled: number;
  last_fired_ms: number | null;
  created_ms: number;
};

export const audioFromRow = (row: AudioRow): AudioEvent => ({
  id: row.id,
  start: row.start_ms,
  end: row.end_ms,
  source: { processName: row.process_name, exePath: row.exe_path, title: row.title, domain: row.domain },
});
export const screenFromRow = (row: ScreenRow): ScreenEvent => ({
  id: row.id,
  start: row.start_ms,
  end: row.end_ms,
  source: { screen: row.screen, processName: row.process_name, exePath: row.exe_path, title: row.title, domain: row.domain },
});
export const entryFromRow = (row: EntryRow): Entry => ({
  id: row.id,
  start: row.start_ms,
  end: row.end_ms,
  label: row.label,
  category: row.category,
});
type ProjectRow = {
  id: number;
  name: string;
  color: string | null;
  status: ProjectStatus;
  due_day: string | null;
  position: number;
  created_ms: number;
  /** JSON list of match words; absent before the column existed. */
  match_words?: string | null;
};
type SubtaskRow = {
  id: number;
  project_id: number;
  title: string;
  unit: string | null;
  total: number | null;
  done_amount: number;
  done_ms: number | null;
  due_day: string | null;
  position: number;
};
const projectFromRow = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  color: r.color,
  status: r.status,
  due: r.due_day,
  position: r.position,
  createdAt: r.created_ms,
  match: matchWords(r.match_words),
});
function matchWords(json: string | null | undefined): string[] {
  if (!json) return [];
  try {
    const list = JSON.parse(json) as unknown;
    return Array.isArray(list) ? list.filter((w): w is string => typeof w === 'string' && w.trim() !== '') : [];
  } catch {
    return [];
  }
}
const subtaskFromRow = (r: SubtaskRow): Subtask => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  unit: r.unit,
  total: r.total,
  done: r.done_amount,
  doneAt: r.done_ms,
  due: r.due_day,
  position: r.position,
});
const SUBTASK_SELECT = `SELECT s.*, s.base + COALESCE((SELECT SUM(amount) FROM progress p WHERE p.subtask_id = s.id), 0) AS done_amount FROM subtasks s`;

/** A change to a project. Fields left undefined stay as they are. */
export interface ProjectChange {
  name?: string;
  color?: string | null;
  status?: ProjectStatus;
  due?: string | null;
  /** Words that make PC time count toward it; [] clears them. */
  match?: string[];
}

/** A change to a sub-task. Fields left undefined stay as they are. */
export interface SubtaskChange {
  title?: string;
  /** Changing these turns a checkbox into a measured sub-task; both null turns it back. */
  unit?: string | null;
  total?: number | null;
  due?: string | null;
}

type PlanRow = { id: number; day: string; start_ms: number; end_ms: number; label: string; category: string | null; fixed: number };
const planFromRow = (r: PlanRow): PlanBlock => ({ id: r.id, day: r.day, start: r.start_ms, end: r.end_ms, label: r.label, category: r.category, ...(r.fixed ? { fixed: true } : {}) });

type ProposalRow = { id: number; week: string; body: string; status: ProposalStatus; choice: string | null; created_ms: number; decided_ms: number | null };
const proposalFromRow = (r: ProposalRow): Proposal => ({
  ...(JSON.parse(r.body) as WeekProposal),
  id: r.id,
  status: r.status,
  createdAt: r.created_ms,
  decidedAt: r.decided_ms,
  choice: r.choice ? (JSON.parse(r.choice) as ApplyChoice) : null,
});

type WeekAimRow = { id: number; week: string; position: number; text: string; how: string | null; result: GoalResult | null };
const weekAimFromRow = (r: WeekAimRow): WeekAim => ({ id: r.id, week: r.week, text: r.text, how: r.how, result: r.result });

const taskFromRow = (row: TaskRow): Task => ({
  id: row.id, day: row.day, text: row.text, doneAt: row.done_ms,
  ...(row.resume_note ? { resumeNote: row.resume_note } : {}),
  ...(row.original && row.original_day ? { original: { id: row.original, day: row.original_day } } : {}),
  ...(row.moves ? { moves: row.moves } : {}),
  ...(row.forwarded ? { forwarded: row.forwarded } : {}),
  ...(row.later ? { later: true } : {}),
  ...(row.target_json ? { target: JSON.parse(row.target_json) as TaskTarget } : {}),
});
const reminderFromRow = (row: ReminderRow): Reminder => ({
  id: row.id,
  text: row.text,
  schedule: parseSchedule(JSON.parse(row.schedule)),
  enabled: row.enabled === 1,
  lastFiredAt: row.last_fired_ms,
  createdAt: row.created_ms,
});

export class Journal {
  private readonly db: Database.Database;
  /** What the band measured (wearable.ts). */
  readonly wearable: WearableStore;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('synchronous = NORMAL');
    this.db.pragma('busy_timeout = 5000');
    this.db.pragma('secure_delete = ON');
    migrate(this.db);
    // SQLite's built-in lower() only folds ASCII. Search literal multilingual
    // phrases without a second copy of the journal or a separate search index.
    this.db.function('note_contains', { deterministic: true }, (value: unknown, phrase: unknown) =>
      Number(typeof value === 'string' && value.toLowerCase().includes(String(phrase))));
    this.wearable = new WearableStore(this.db);
  }

  // Background audio -------------------------------------------------------

  startAudio(source: AudioSource, start: number, end: number): number {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO audio_events (start_ms, end_ms, process_name, exe_path, title, domain) VALUES (?, ?, ?, ?, ?, ?)')
      .run(start, end, source.processName, source.exePath, source.title, source.domain);
    return Number(lastInsertRowid);
  }

  extendAudio(id: number, end: number): void {
    this.db.prepare('UPDATE audio_events SET end_ms = ? WHERE id = ? AND end_ms <= ?').run(end, id, end);
  }

  audioBetween(from: number, to: number): AudioEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM audio_events WHERE start_ms < ? AND end_ms > ? ORDER BY start_ms, id')
      .all(to, from) as AudioRow[];
    return rows.map(audioFromRow).map((e) => ({ ...e, start: Math.max(e.start, from), end: Math.min(e.end, to) }));
  }

  // Other screens ----------------------------------------------------------

  startScreen(source: ScreenSource, start: number, end: number): number {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO screen_events (start_ms, end_ms, screen, process_name, exe_path, title, domain) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(start, end, source.screen, source.processName, source.exePath, source.title, source.domain);
    return Number(lastInsertRowid);
  }

  extendScreen(id: number, end: number): void {
    this.db.prepare('UPDATE screen_events SET end_ms = ? WHERE id = ? AND end_ms <= ?').run(end, id, end);
  }

  screensBetween(from: number, to: number): ScreenEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM screen_events WHERE start_ms < ? AND end_ms > ? ORDER BY start_ms, id')
      .all(to, from) as ScreenRow[];
    return rows.map(screenFromRow).map((e) => ({ ...e, start: Math.max(e.start, from), end: Math.min(e.end, to) }));
  }

  // Quiet a gap without creating an activity or retaining any draft text.
  privateTimesBetween(from: number, to: number) {
    return this.db.prepare(`SELECT id, start_ms AS start, end_ms AS end FROM private_times
      WHERE start_ms < ? AND end_ms > ? ORDER BY start_ms`).all(to, from) as { id: number; start: number; end: number }[];
  }

  markPrivate(start: number, end: number) {
    return this.db.transaction(() => {
      const [existing] = this.privateTimesBetween(start, end);
      if (existing) return existing.start === start && existing.end === end ? { ...existing, replay: true } : null;
      if (this.entriesBetween(start, end).length) return null;
      const row = this.db.prepare('INSERT INTO private_times (start_ms, end_ms) VALUES (?, ?)').run(start, end);
      return { id: Number(row.lastInsertRowid), start, end, replay: false };
    }).immediate();
  }

  reopenPrivate(id: number) {
    return this.db.prepare('DELETE FROM private_times WHERE id = ?').run(id).changes > 0;
  }

  // Entries you log for gaps -----------------------------------------------

  entriesBetween(from: number, to: number): Entry[] {
    const rows = this.db
      .prepare('SELECT * FROM entries WHERE start_ms < ? AND end_ms > ? ORDER BY start_ms, id')
      .all(to, from) as EntryRow[];
    return rows.map(entryFromRow);
  }

  addEntry(entry: Omit<Entry, 'id'>, now = Date.now()): Entry {
    return this.logEntry(entry, now).entry;
  }

  logEntry(entry: Omit<Entry, 'id'>, now = Date.now()) {
    return this.db.transaction(() => this.insertEntry(entry, now)).immediate();
  }

  // Quick add can run without a timeline in view. Never silently double-count
  // an existing entry, including time already linked to a workout.
  logPastActivity(entry: Omit<Entry, 'id'>, now: number) {
    return this.db.transaction(() => {
      const overlapping = this.entriesBetween(entry.start, entry.end);
      if (overlapping.some((e) => e.start !== entry.start || e.end !== entry.end ||
        e.label !== entry.label || e.category !== entry.category)) return null;
      return this.insertEntry(entry, now);
    }).immediate();
  }

  // Two sides of one gap are a single edit. A retry can acknowledge an
  // identical pair but must never grant Undo for pre-existing entries.
  logSplit(parts: [Omit<Entry, 'id'>, Omit<Entry, 'id'>], now = Date.now()) {
    return this.db.transaction(() => {
      const existing = this.entriesBetween(parts[0].start, parts[1].end);
      if (existing.length) {
        const replay = existing.length === 2 && parts.every((part, i) => {
          const row = existing[i]!;
          return row.start === part.start && row.end === part.end && row.label === part.label && row.category === part.category;
        });
        return replay ? { parts: existing, created: null } : null;
      }
      return { parts: parts.map((part) => this.insertEntry(part, now).entry), created: now };
    }).immediate();
  }

  undoSplit(parts: [Entry, Entry], created: number): boolean {
    return this.db.transaction(() => {
      const same = this.db.prepare(`SELECT 1 FROM entries WHERE id = ? AND created_ms = ? AND workout_id IS NULL
        AND start_ms = ? AND end_ms = ? AND label = ? AND category IS ?`);
      if (!parts.every((e) => same.get(e.id, created, e.start, e.end, e.label, e.category))) return false;
      this.db.prepare('DELETE FROM entries WHERE id IN (?, ?)').run(parts[0].id, parts[1].id);
      return true;
    }).immediate();
  }

  private insertEntry(entry: Omit<Entry, 'id'>, now: number) {
    // The same answer sent twice (a double click, a retried request) is saved once.
    const same = this.db
      .prepare('SELECT id, category FROM entries WHERE start_ms = ? AND end_ms = ? AND label = ? LIMIT 1')
      .get(entry.start, entry.end, entry.label) as { id: number; category: string | null } | undefined;
    if (same) return { entry: { ...entry, id: same.id, category: same.category }, created: null };
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO entries (start_ms, end_ms, label, category, created_ms) VALUES (?, ?, ?, ?, ?)')
      .run(entry.start, entry.end, entry.label, entry.category, now);
    return { entry: { ...entry, id: Number(lastInsertRowid) }, created: now };
  }

  // A delayed Undo must leave edits and entries reusing a deleted row's id alone.
  undoEntry(entry: Entry, created: number): boolean {
    return this.db.prepare(`DELETE FROM entries WHERE id = ? AND created_ms = ?
      AND start_ms = ? AND end_ms = ? AND label = ? AND category IS ?`)
      .run(entry.id, created, entry.start, entry.end, entry.label, entry.category).changes > 0;
  }

  updateEntry(id: number, entry: Omit<Entry, 'id'>): boolean {
    return (
      this.db
        .prepare('UPDATE entries SET start_ms = ?, end_ms = ?, label = ?, category = ? WHERE id = ?')
        .run(entry.start, entry.end, entry.label, entry.category, id).changes > 0
    );
  }

  deleteEntry(id: number): boolean {
    return this.db.prepare('DELETE FROM entries WHERE id = ?').run(id).changes > 0;
  }

  // Tasks ------------------------------------------------------------------

  tasks(day: string): Task[] {
    return (this.db.prepare(taskSelect + ' WHERE t.day = ? ORDER BY t.id').all(day) as TaskRow[]).map(taskFromRow);
  }

  laterTasks() {
    return (this.db.prepare(taskSelect + ' WHERE t.later = 1 AND t.done_ms IS NULL AND n.id IS NULL ORDER BY t.day, t.id').all() as TaskRow[]).map(taskFromRow);
  }

  deferTask(id: number, from: string) {
    return this.db.prepare(`UPDATE tasks SET later = 1 WHERE id = ? AND day = ? AND done_ms IS NULL
      AND NOT EXISTS (SELECT 1 FROM tasks WHERE from_task = ?)`).run(id, from, id).changes > 0;
  }

  private forwardTask(task: Task, day: string, title: string, now: number) {
    const result = this.db.prepare(`INSERT INTO tasks (day, text, resume_note, created_ms, from_task, original, moves)
      VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`)
      .get(day, title, task.resumeNote ?? null, now, task.id, task.original?.id ?? task.id, (task.moves ?? 0) + 1) as { id: number };
    if (task.later) this.db.prepare('UPDATE tasks SET later = 0 WHERE id = ?').run(task.id);
    // Move the single link, including its decision, along the carry-over chain.
    if (task.target) this.db.prepare('UPDATE task_targets SET task_id = ? WHERE task_id = ?').run(result.id, task.id);
    return taskFromRow(this.db.prepare(taskSelect + ' WHERE t.id = ?').get(result.id) as TaskRow);
  }

  scheduleTask(id: number, from: string, to: string, title?: string, now = Date.now()) {
    return this.db.transaction(() => {
      const task = this.tasks(from).find((t) => t.id === id);
      if (!task || task.doneAt !== null || task.forwarded || to <= from || this.focusSession(now)?.taskId === id) return null;
      const text = title ?? task.text;
      if (this.tasks(to).some((t) => t.text === text)) return null;
      return this.forwardTask(task, to, text, now);
    }).immediate();
  }

  addTask(day: string, text: string, now = Date.now(), resumeNote: string | null = null): Task {
    const row = this.db
      .prepare('INSERT INTO tasks (day, text, created_ms, resume_note) VALUES (?, ?, ?, ?) RETURNING *')
      .get(day, text, now, resumeNote) as TaskRow;
    return taskFromRow(row);
  }

  task(id: number) {
    const row = this.db.prepare(taskSelect + ' WHERE t.id = ?').get(id) as TaskRow | undefined;
    return row ? taskFromRow(row) : null;
  }

  private availableTarget(id: number) {
    const s = this.subtask(id);
    return s && s.done < (s.total ?? 1) && this.project(s.projectId)?.status === 'active';
  }

  addLinkedTask(day: string, text: string, now: number, note: string | null, subtaskId: number) {
    return this.db.transaction(() => {
      if (!this.availableTarget(subtaskId)) return null;
      const task = this.addTask(day, text, now, note);
      this.db.prepare('INSERT INTO task_targets (task_id, subtask_id) VALUES (?, ?)').run(task.id, subtaskId);
      return this.task(task.id);
    }).immediate();
  }

  // Project shortcuts prefer an open task. Quick Add can still deliberately
  // link several separate tasks to the same target.
  targetTasks(projectId: number, from: string) {
    return this.db.prepare(`SELECT t.id, t.day, t.done_ms AS doneAt, l.subtask_id AS subtaskId
      FROM task_targets l JOIN tasks t ON t.id = l.task_id JOIN subtasks s ON s.id = l.subtask_id
      WHERE s.project_id = ? AND t.day >= ?
      ORDER BY t.done_ms IS NOT NULL, t.id`).all(projectId, from) as { id: number; day: string; doneAt: number | null; subtaskId: number }[];
  }

  createTargetTask(subtaskId: number, day: string, text: string, note: string | null, expected: Record<string, unknown>, now = Date.now()) {
    return this.db.transaction(() => {
      const s = this.subtask(subtaskId);
      if (!s || s.projectId !== expected['projectId'] || s.title !== expected['title']) return null;
      const existing = this.targetTasks(s.projectId, day).find((t) => t.day === day && t.subtaskId === subtaskId);
      if (existing) return { created: false, task: this.task(existing.id)! };

      // Recheck inside the same write transaction as the insert. A second
      // window may have edited the plan, recorded progress or created the task.
      const target = this.targets(subtaskId).find((t) => t.day === day)?.amount ?? null;
      const doneToday = this.progressBetween(day, day, s.projectId)
        .reduce((sum, p) => sum + (p.subtaskId === subtaskId ? p.amount : 0), 0);
      if (s.total !== expected['total'] || s.unit !== expected['unit'] || s.done !== expected['done'] ||
          target !== expected['target'] || Math.max(0, doneToday) !== expected['doneToday'] ||
          (target !== null && doneToday >= target)) return null;
      const task = this.addLinkedTask(day, text, now, note, subtaskId);
      return task ? { created: true, task } : null;
    }).immediate();
  }

  linkTask(id: number, previous: number | null, subtaskId: number | null) {
    return this.db.transaction(() => {
      const task = this.task(id);
      if (!task || task.forwarded || task.doneAt !== null || task.target?.amount) return null;
      if ((task.target?.subtaskId ?? null) === subtaskId) return task;
      if ((task.target?.linkId ?? null) !== previous || (subtaskId !== null && !this.availableTarget(subtaskId))) return null;
      this.db.prepare('DELETE FROM task_targets WHERE task_id = ?').run(id);
      if (subtaskId !== null) this.db.prepare('INSERT INTO task_targets (task_id, subtask_id) VALUES (?, ?)').run(id, subtaskId);
      return this.task(id);
    }).immediate();
  }

  // Compare the actual values shown in the confirmation before adding to them.
  // The decision and the task completion commit together, even across windows.
  completeLinkedTask(id: number, linkId: number, amount: number, expected: Record<string, unknown>, now = Date.now()) {
    return this.db.transaction(() => {
      const task = this.task(id);
      const target = task?.target;
      if (!task || !target || target.linkId !== linkId || task.forwarded) return null;
      if (target.amount !== null || task.doneAt !== null) {
        return task.doneAt !== null && target.amount === amount ? task : null;
      }
      if (!Number.isSafeInteger(amount) || amount < 0 || amount > 1_000_000) return null;
      if (amount > 0) {
        if (target.status !== 'active' || amount > (target.total ?? 1) - target.done ||
            target.done !== expected['done'] || target.doneToday !== expected['doneToday'] ||
            target.total !== expected['total'] || target.unit !== expected['unit']) return null;
        const saved = target.total === null
          ? this.setSubtaskDone(target.subtaskId, true, task.day, now)
          : this.addProgress(target.subtaskId, task.day, amount, now);
        if (!saved) return null;
        this.db.prepare('UPDATE project_days SET skipped = 0, updated_ms = ? WHERE project_id = ? AND day = ? AND skipped = 1')
          .run(now, target.projectId, task.day);
      }
      this.db.prepare('UPDATE task_targets SET amount = ?, counted_day = ?, counted_unit = ? WHERE id = ?')
        .run(amount, amount ? task.day : null, amount ? target.unit : null, linkId);
      return this.updateTask(id, { done: true }, now);
    }).immediate();
  }

  updateTask(id: number, change: { text?: string; done?: boolean; resumeNote?: string | null }, now = Date.now()): Task | null {
    // Update only the requested fields. A note sent from another window must not undo a completion.
    this.db.prepare(`UPDATE tasks SET
      text = coalesce(?, text),
      done_ms = CASE ? WHEN 1 THEN coalesce(done_ms, ?) WHEN 0 THEN NULL ELSE done_ms END,
      resume_note = CASE WHEN ? THEN ? ELSE resume_note END
      WHERE id = ?`).run(
      change.text ?? null, change.done === undefined ? null : Number(change.done), now,
      Number(change.resumeNote !== undefined), change.resumeNote ?? null, id,
    );
    return this.task(id);
  }

  deleteTask(id: number): boolean {
    return this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id).changes > 0;
  }

  focusSession(now = Date.now()): FocusSession | null {
    const row = this.db.prepare(`SELECT f.id, f.task_id AS taskId, t.text, f.started_ms AS started, f.ends_ms AS ends,
      COALESCE(f.ends_ms, f.started_ms + ${OPEN_FOCUS_MS}) AS expires
      FROM focus_session f JOIN tasks t ON t.id = f.task_id WHERE t.done_ms IS NULL AND expires > ?`)
      .get(now) as FocusSession | undefined;
    return row ?? null;
  }

  startFocus(taskId: number, minutes: number | null, now = Date.now()) {
    return this.db.transaction(() => {
      const task = this.task(taskId);
      if (this.focusSession(now) || !task || task.doneAt !== null || task.forwarded || task.later) return null;
      this.db.prepare('DELETE FROM focus_session').run();
      this.db.prepare('INSERT INTO focus_session VALUES (?, ?, ?, ?)').run(randomBytes(12).toString('hex'), taskId, now, minutes ? now + minutes * 60_000 : null);
      return this.focusSession(now);
    }).immediate();
  }

  stopFocus(id: string) {
    return this.db.prepare('DELETE FROM focus_session WHERE id = ?').run(id).changes === 1;
  }

  /** Copies the unfinished tasks of one day to another, skipping any already there. */
  carryOver(fromDay: string, toDay: string, now = Date.now()): Task[] {
    return this.db.transaction(() => {
      const existing = new Set(this.tasks(toDay).map((t) => t.text));
      const added: Task[] = [];
      for (const task of this.tasks(fromDay)) {
        if (task.doneAt !== null || task.forwarded || task.later || existing.has(task.text) || toDay <= fromDay) continue;
        added.push(this.forwardTask(task, toDay, task.text, now));
        existing.add(task.text);
      }
      return added;
    }).immediate();
  }

  // Check-ins: mood and energy -----------------------------------------------

  checkins(day: string): Checkin[] {
    return this.checkinsBetween(day, day);
  }

  lastCheckinBefore(day: string): string | null {
    return this.db.prepare('SELECT MAX(day) FROM checkins WHERE day < ? AND (mood IS NOT NULL OR energy IS NOT NULL OR note IS NOT NULL)')
      .pluck().get(day) as string | null;
  }

  /** Every check-in from one day to another, both included, oldest first. */
  checkinsBetween(fromDay: string, toDay: string): Checkin[] {
    const rows = this.db
      .prepare("SELECT * FROM checkins WHERE day >= ? AND day <= ? ORDER BY day, CASE part WHEN 'morning' THEN 0 ELSE 1 END")
      .all(fromDay, toDay) as { day: string; part: CheckinPart; mood: number | null; energy: number | null; note: string | null; at_ms: number }[];
    return rows.map((r) => ({ day: r.day, part: r.part, mood: r.mood, energy: r.energy, note: r.note, at: r.at_ms }));
  }

  /** Saves the morning or evening check-in. Fields left undefined keep what's there. */
  setCheckin(day: string, part: CheckinPart, change: { mood?: number | null; energy?: number | null; note?: string | null }, now = Date.now()): Checkin {
    const current = this.checkins(day).find((c) => c.part === part);
    const next: Checkin = {
      day,
      part,
      mood: change.mood === undefined ? (current?.mood ?? null) : change.mood,
      energy: change.energy === undefined ? (current?.energy ?? null) : change.energy,
      note: change.note === undefined ? (current?.note ?? null) : change.note,
      at: now,
    };
    this.db
      .prepare(
        `INSERT INTO checkins (day, part, mood, energy, note, at_ms) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (day, part) DO UPDATE SET mood = excluded.mood, energy = excluded.energy, note = excluded.note, at_ms = excluded.at_ms`,
      )
      .run(day, part, next.mood, next.energy, next.note, now);
    return next;
  }

  // Goals ------------------------------------------------------------------

  goals(day: string): Goal[] {
    return this.goalsBetween(day, day);
  }

  goalsBetween(fromDay: string, toDay: string): Goal[] {
    const rows = this.db.prepare(`SELECT g.*, l.task_id FROM goals g LEFT JOIN goal_tasks l ON l.goal_id = g.id
      WHERE g.day >= ? AND g.day <= ? ORDER BY g.day, g.id`).all(fromDay, toDay) as {
      id: number;
      day: string;
      text: string;
      result: GoalResult | null;
      task_id: number | null;
    }[];
    return rows.map((r) => ({ id: r.id, day: r.day, text: r.text, result: r.result, ...(r.task_id ? { taskId: r.task_id } : {}) }));
  }

  // Link an existing task or capture one once, even when two windows are open.
  // The link stays with the original day if the task gets carried forward.
  setGoalTask(id: number, day: string, expected: number | null, choice: number | 'new' | null, now = Date.now()) {
    return this.db.transaction(() => {
      const goal = this.goals(day).find(g => g.id === id);
      if (!goal || (goal.taskId ?? null) !== expected) return false;
      if (choice === null) {
        this.db.prepare('DELETE FROM goal_tasks WHERE goal_id = ?').run(id);
        return true;
      }
      const task = choice === 'new' ? this.addTask(day, goal.text, now) : this.task(choice);
      if (!task || task.day !== day || task.forwarded || task.later) return false;
      this.db.prepare('INSERT INTO goal_tasks VALUES (?, ?) ON CONFLICT(goal_id) DO UPDATE SET task_id=excluded.task_id').run(id, task.id);
      return true;
    }).immediate();
  }

  addGoal(day: string, text: string, now = Date.now()): Goal {
    const { lastInsertRowid } = this.db.prepare('INSERT INTO goals (day, text, result, created_ms) VALUES (?, ?, NULL, ?)').run(day, text, now);
    return { id: Number(lastInsertRowid), day, text, result: null };
  }

  updateGoal(id: number, change: { text?: string; result?: GoalResult | null }): Goal | null {
    const row = this.db.prepare('SELECT * FROM goals WHERE id = ?').get(id) as { id: number; day: string; text: string; result: GoalResult | null } | undefined;
    if (!row) return null;
    const text = change.text ?? row.text;
    const result = change.result === undefined ? row.result : change.result;
    this.db.prepare('UPDATE goals SET text = ?, result = ? WHERE id = ?').run(text, result, id);
    return { id, day: row.day, text, result };
  }

  deleteGoal(id: number): boolean {
    return this.db.prepare('DELETE FROM goals WHERE id = ?').run(id).changes > 0;
  }

  // The day's plan -----------------------------------------------------------

  planBlocks(day: string): PlanBlock[] {
    return this.planBlocksBetween(day, day);
  }

  /** Snapshot clock times, not references to editable plan rows. End minutes can extend into tomorrow. */
  saveTemplate(name: string, day: string) {
    return this.db.transaction(() => {
      const minutes = (ms: number) => new Date(ms).getHours() * 60 + new Date(ms).getMinutes();
      const blocks = this.planBlocks(day).map(({ label, category, start, end, fixed }) => ({
        label, category, fixed, from: minutes(start),
        to: minutes(end) + (new Date(start).getDate() === new Date(end).getDate() ? 0 : 1440),
      }));
      if (!blocks.length) return { error: 'Add a block before saving a template' };
      const row = this.db.prepare('INSERT OR IGNORE INTO day_templates (name, blocks) VALUES (?, ?)').run(name, JSON.stringify(blocks));
      if (!row.changes) return { error: 'That template name is already in use' };
      return { id: Number(row.lastInsertRowid), name };
    }).immediate();
  }

  dayTemplates() {
    return this.db.prepare('SELECT id, name FROM day_templates ORDER BY name COLLATE NOCASE').all() as { id: number; name: string }[];
  }

  deleteTemplate(id: number) {
    return this.db.prepare('DELETE FROM day_templates WHERE id = ?').run(id).changes > 0;
  }

  /** Preview and apply use the same overlap rules. Only selected rows can be inserted.
   * Recheck against neighbours across midnight while holding the write lock. */
  useTemplate(id: number, day: string, selected?: number[], now = Date.now()) {
    const run = this.db.transaction(() => {
      const row = this.db.prepare('SELECT blocks FROM day_templates WHERE id = ?').get(id) as { blocks: string } | undefined;
      if (!row) return null;
      const saved = JSON.parse(row.blocks) as { label: string; category: string | null; fixed?: boolean; from: number; to: number }[];
      const at = (m: number) => new Date(day + 'T00:00:00').setHours(0, m, 0, 0);
      const existing = this.db.prepare('SELECT start_ms AS start, end_ms AS end, label FROM plan_blocks WHERE start_ms < ? AND end_ms > ?')
        .all(at(2880), at(0)) as { start: number; end: number; label: string }[];
      const added: PlanBlock[] = [];
      const blocks = saved.map(({ from, to, label, category, fixed }, index) => {
        const start = at(from);
        const end = at(to);
        const overlap = existing.find((b) => b.start < end && b.end > start);
        const invalid = end <= start || end - start > 86400000 || new Date(start).getHours() * 60 + new Date(start).getMinutes() !== from
          || new Date(end).getHours() * 60 + new Date(end).getMinutes() !== to % 1440;
        const reason = invalid ? 'Clock change' : overlap ? 'Overlaps ' + overlap.label : null;
        const block = { day, start, end, label, category, ...(fixed ? { fixed: true } : {}) };
        if (!reason && (!selected || selected.includes(index))) {
          existing.push(block);
          if (selected) added.push(this.addPlanBlock(block, now));
        }
        return { ...block, index, reason };
      });
      return { blocks, added };
    });
    return selected ? run.immediate() : run();
  }

  /** Every planned block from one day to another, both included, in time order. */
  planBlocksBetween(fromDay: string, toDay: string): PlanBlock[] {
    const rows = this.db.prepare('SELECT * FROM plan_blocks WHERE day >= ? AND day <= ? ORDER BY start_ms, id').all(fromDay, toDay) as PlanRow[];
    return rows.map(planFromRow);
  }

  planBlock(id: number): PlanBlock | null {
    const row = this.db.prepare('SELECT * FROM plan_blocks WHERE id = ?').get(id) as PlanRow | undefined;
    return row ? planFromRow(row) : null;
  }

  addPlanBlock(block: Omit<PlanBlock, 'id'>, now = Date.now()): PlanBlock {
    // The same block sent twice (a double click, a retried request) is saved once.
    const same = this.db
      .prepare('SELECT * FROM plan_blocks WHERE day = ? AND start_ms = ? AND end_ms = ? AND label = ? LIMIT 1')
      .get(block.day, block.start, block.end, block.label) as PlanRow | undefined;
    if (same) return planFromRow(same);
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO plan_blocks (day, start_ms, end_ms, label, category, created_ms, fixed) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(block.day, block.start, block.end, block.label, block.category, now, block.fixed ? 1 : 0);
    return { ...block, id: Number(lastInsertRowid) };
  }

  /** Changes a block's time, label, or category. Its day stays. */
  updatePlanBlock(id: number, change: Partial<Omit<PlanBlock, 'id' | 'day'>>): PlanBlock | null {
    const current = this.planBlock(id);
    if (!current) return null;
    const next: PlanBlock = {
      ...current,
      start: change.start ?? current.start,
      end: change.end ?? current.end,
      label: change.label ?? current.label,
      category: change.category === undefined ? current.category : change.category,
    };
    if (next.end <= next.start) return null;
    if (change.fixed !== undefined) next.fixed = change.fixed;
    this.db
      .prepare('UPDATE plan_blocks SET start_ms = ?, end_ms = ?, label = ?, category = ?, fixed = ? WHERE id = ?')
      .run(next.start, next.end, next.label, next.category, next.fixed ? 1 : 0, id);
    return next;
  }

  deletePlanBlock(id: number): boolean {
    return this.db.prepare('DELETE FROM plan_blocks WHERE id = ?').run(id).changes > 0;
  }

  planChanges(day: string) {
    const rows = this.db.prepare('SELECT * FROM plan_changes WHERE day = ? ORDER BY id DESC').all(day) as
      { id: number; original: string; revised: string; moved: string | null; undoable: number }[];
    return rows.map((r) => ({
      id: r.id, original: JSON.parse(r.original) as PlanBlock, revised: JSON.parse(r.revised) as PlanBlock,
      moved: r.moved ? JSON.parse(r.moved) as PlanBlock : null, undoable: !!r.undoable,
    }));
  }

  private overlap(start: number, end: number, except = -1) {
    return this.db.prepare('SELECT label FROM plan_blocks WHERE id <> ? AND start_ms < ? AND end_ms > ? LIMIT 1')
      .get(except, end, start) as { label: string } | undefined;
  }

  // Only the selected, unfinished block can change. Never push later commitments.
  adjustPlan(id: number, start: number, tomorrow: number | null, now: number, expected?: string) {
    const run = this.db.transaction(() => {
      const original = this.planBlock(id);
      if (!original || original.fixed || original.day !== dayKey(now) || original.end <= now) {
        return { error: 'Choose an unfinished, flexible block today.' };
      }
      if (start < Math.floor(now / 60000) * 60000 || start <= original.start || start >= original.end || dayKey(start) !== original.day) {
        return { error: 'Choose a later start today, before the block ends.' };
      }
      const revised = { ...original, start };
      const conflict = this.overlap(start, revised.end, id);
      if (conflict) return { error: 'Today overlaps ' + conflict.label };
      const next = addDays(original.day, 1);
      const lost = start - original.start;
      let extra = null;
      if (tomorrow !== null) {
        if (dayKey(tomorrow) !== next || dayKey(tomorrow + lost - 1) !== next || tomorrow < original.end) {
          return { error: 'Choose a time that fits entirely in tomorrow’s free hours.' };
        }
        const busy = this.overlap(tomorrow, tomorrow + lost);
        if (busy) return { error: 'Tomorrow overlaps ' + busy.label };
        extra = { day: next, start: tomorrow, end: tomorrow + lost, label: original.label, category: original.category };
      }
      const version = createHash('sha256').update(JSON.stringify([original, start, tomorrow])).digest('hex');
      if (expected !== undefined) {
        if (version !== expected) return { error: 'The plan changed. Check the preview again.' };
        this.updatePlanBlock(id, { start });
        const moved = extra ? this.addPlanBlock(extra, now) : null;
        this.db.prepare('INSERT INTO plan_changes (day, block_id, moved_id, original, revised, moved) VALUES (?, ?, ?, ?, ?, ?)')
          .run(original.day, id, moved?.id ?? null, JSON.stringify(original), JSON.stringify(revised), moved ? JSON.stringify(moved) : null);
      }
      return { original, revised, extra, version };
    });
    return expected === undefined ? run() : run.immediate();
  }

  undoPlanChange(id: number, now: number) {
    return this.db.transaction(() => {
      const change = this.planChanges(dayKey(now)).find((c) => c.id === id);
      if (!change?.undoable || change.original.end <= now) return false;
      const b = change.original;
      if (this.overlap(b.start, b.end, b.id)) return false;
      this.updatePlanBlock(b.id, { start: b.start });
      if (change.moved) this.deletePlanBlock(change.moved.id);
      this.db.prepare('DELETE FROM plan_changes WHERE id = ?').run(id);
      return true;
    }).immediate();
  }

  /**
   * Copies one day's plan to another at the same clock times, skipping blocks already
   * there. `shift` moves a time from the first day to the second (DST-safe in the caller).
   */
  copyPlan(fromDay: string, toDay: string, shift: (ms: number) => number, now = Date.now()): PlanBlock[] {
    return this.db.transaction(() => {
      const existing = new Set(this.planBlocks(toDay).map((b) => `${b.start}|${b.label}`));
      const added: PlanBlock[] = [];
      for (const b of this.planBlocks(fromDay)) {
        const start = shift(b.start);
        if (existing.has(`${start}|${b.label}`)) continue;
        added.push(this.addPlanBlock({ day: toDay, start, end: shift(b.end), label: b.label, category: b.category, ...(b.fixed ? { fixed: true } : {}) }, now));
      }
      return added;
    })();
  }

  // Weekly reviews -----------------------------------------------------------

  review(week: string): Review | null {
    const row = this.db.prepare('SELECT * FROM reviews WHERE week = ?').get(week) as
      | { week: string; went_well: string | null; to_change: string | null; updated_ms: number }
      | undefined;
    return row ? { week: row.week, wentWell: row.went_well, toChange: row.to_change, updatedAt: row.updated_ms } : null;
  }

  setReview(week: string, change: { wentWell?: string | null; toChange?: string | null }, now = Date.now()): Review {
    const current = this.review(week);
    const next: Review = {
      week,
      wentWell: change.wentWell === undefined ? (current?.wentWell ?? null) : change.wentWell,
      toChange: change.toChange === undefined ? (current?.toChange ?? null) : change.toChange,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO reviews (week, went_well, to_change, updated_ms) VALUES (?, ?, ?, ?)
         ON CONFLICT (week) DO UPDATE SET went_well = excluded.went_well, to_change = excluded.to_change, updated_ms = excluded.updated_ms`,
      )
      .run(week, next.wentWell, next.toChange, now);
    return next;
  }

  // Quick notes are independent of the day’s learning and check-in editors.
  quickNotes(day: string, includePending = false) {
    return this.db.prepare(`SELECT id, day, kind, text, created_ms AS created, reviewed FROM quick_notes
      WHERE day = ? ${includePending ? 'OR (day < ? AND reviewed = 0)' : ''}
      ORDER BY day DESC, id DESC`).all(...(includePending ? [day, day] : [day])) as QuickNote[];
  }

  addQuickNote(kind: QuickNote['kind'], text: string, requestId: string, now: number) {
    return this.db.transaction(() => {
      this.db.prepare(`INSERT INTO quick_notes (day, kind, text, request_id, created_ms)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT(request_id) DO NOTHING`).run(dayKey(now), kind, text, requestId, now);
      const row = this.db.prepare(`SELECT id, day, kind, text, created_ms AS created, reviewed
        FROM quick_notes WHERE request_id = ?`).get(requestId) as QuickNote;
      return row.kind === kind && row.text === text ? row : null;
    }).immediate();
  }

  reviewQuickNote(id: number, reviewed: boolean) {
    return this.db.prepare('UPDATE quick_notes SET reviewed = ? WHERE id = ?').run(Number(reviewed), id).changes > 0;
  }

  deleteQuickNote(id: number) {
    return this.db.prepare('DELETE FROM quick_notes WHERE id = ?').run(id).changes > 0;
  }

  // What you learned ----------------------------------------------------------

  searchNotes(query: string, from: string, to: string, offset = 0) {
    const rows = this.db.prepare(`
      SELECT * FROM (
        SELECT day, 'learned' AS kind, text AS note, NULL AS projectId, NULL AS name, NULL AS quickId FROM learnings
        UNION ALL SELECT day, part, note, NULL, NULL, NULL FROM checkins
        UNION ALL SELECT d.day, 'project', d.note, p.id, p.name, NULL FROM project_days d JOIN projects p ON p.id = d.project_id
        UNION ALL SELECT day, kind, text, NULL, NULL, id FROM quick_notes
      ) WHERE day BETWEEN ? AND ? AND note IS NOT NULL AND note <> '' AND note_contains(note, ?)
      ORDER BY day DESC, kind, projectId, quickId DESC LIMIT 16 OFFSET ?`)
      .all(from, to, query.trim().toLowerCase(), offset) as {
        day: string; kind: 'learned' | 'morning' | 'evening' | 'project' | 'idea' | 'note'; note: string; projectId: number | null; name: string | null; quickId: number | null;
      }[];
    return { items: rows.slice(0, 15), more: rows.length > 15 };
  }

  learning(day: string): Learning | null {
    const row = this.db.prepare('SELECT day, text, updated_ms FROM learnings WHERE day = ?').get(day) as
      | { day: string; text: string; updated_ms: number }
      | undefined;
    return row ? { day: row.day, text: row.text, updatedAt: row.updated_ms } : null;
  }

  /** Days from `fromDay` to `toDay` (inclusive) where you wrote something, oldest first. */
  learningsBetween(fromDay: string, toDay: string): Learning[] {
    const rows = this.db
      .prepare('SELECT day, text, updated_ms FROM learnings WHERE day BETWEEN ? AND ? ORDER BY day')
      .all(fromDay, toDay) as { day: string; text: string; updated_ms: number }[];
    return rows.map((r) => ({ day: r.day, text: r.text, updatedAt: r.updated_ms }));
  }

  /** Saves what you learned on a day. Empty text clears it; returns null then. */
  setLearning(day: string, text: string | null, now = Date.now()): Learning | null {
    const trimmed = text?.trim() ? text : null;
    if (!trimmed) {
      this.db.prepare('DELETE FROM learnings WHERE day = ?').run(day);
      return null;
    }
    this.db
      .prepare(
        `INSERT INTO learnings (day, text, updated_ms) VALUES (?, ?, ?)
         ON CONFLICT (day) DO UPDATE SET text = excluded.text, updated_ms = excluded.updated_ms`,
      )
      .run(day, trimmed, now);
    return { day, text: trimmed, updatedAt: now };
  }

  // Proposed plans for a week, and the week's aims ----------------------------

  /** Saves a proposal to look over. An earlier one still waiting for the same week is replaced. */
  addProposal(plan: WeekProposal, now = Date.now()): Proposal {
    return this.db.transaction(() => {
      this.db.prepare("UPDATE proposals SET status = 'replaced', decided_ms = ? WHERE week = ? AND status = 'waiting'").run(now, plan.week);
      const { lastInsertRowid } = this.db
        .prepare("INSERT INTO proposals (week, body, status, created_ms) VALUES (?, ?, 'waiting', ?)")
        .run(plan.week, JSON.stringify(plan), now);
      return this.proposal(Number(lastInsertRowid)) as Proposal;
    })();
  }

  proposal(id: number): Proposal | null {
    const row = this.db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as ProposalRow | undefined;
    return row ? proposalFromRow(row) : null;
  }

  /** The newest proposals first. */
  proposals(limit = 20): Proposal[] {
    const rows = this.db.prepare('SELECT * FROM proposals ORDER BY created_ms DESC, id DESC LIMIT ?').all(limit) as ProposalRow[];
    return rows.map(proposalFromRow);
  }

  /** Proposals waiting to be looked over that still have a day to come, one a week, the earliest week first. */
  waitingProposals(today: string): Proposal[] {
    const rows = this.db.prepare("SELECT * FROM proposals WHERE status = 'waiting' ORDER BY week, created_ms DESC, id DESC").all() as ProposalRow[];
    return rows.map(proposalFromRow).filter((p) => p.days.some((d) => d.day >= today));
  }

  discardProposal(id: number, now = Date.now()): Proposal | null {
    const changed = this.db.prepare("UPDATE proposals SET status = 'discarded', decided_ms = ? WHERE id = ? AND status = 'waiting'").run(now, id).changes;
    return changed ? this.proposal(id) : null;
  }

  /**
   * Applies the days you took: each one's plan is replaced by the blocks you kept, and the
   * aims you kept are added as its goals. The week aims you kept become the week's aims.
   * Days you didn't take, and days the proposal doesn't cover, are left as they are.
   */
  applyProposal(id: number, choice: ApplyChoice, now = Date.now()): { proposal: Proposal; days: number; blocks: number; goals: number; weekAims: number } | null {
    return this.db.transaction(() => {
      const proposal = this.proposal(id);
      if (!proposal || proposal.status !== 'waiting') return null;
      const taken = new Set(choice.days);
      const dropBlocks = new Set(choice.dropBlocks);
      const dropAims = new Set(choice.dropAims);
      const dropWeek = new Set(choice.dropWeekAims);
      let days = 0;
      let blocks = 0;
      let goals = 0;
      for (const d of proposal.days) {
        if (!taken.has(d.day)) continue;
        days++;
        this.db.prepare('DELETE FROM plan_blocks WHERE day = ?').run(d.day);
        for (const [i, b] of d.blocks.entries()) {
          if (dropBlocks.has(`${d.day}#${i}`)) continue;
          this.addPlanBlock({ day: d.day, ...blockTimes(d.day, b.start, b.end), label: b.label, category: b.category }, now);
          blocks++;
        }
        const existing = new Set(this.goals(d.day).map((g) => g.text.trim().toLowerCase()));
        for (const [i, a] of d.aims.entries()) {
          if (dropAims.has(`${d.day}#${i}`) || (a.aim !== null && dropWeek.has(a.aim))) continue;
          if (existing.has(a.text.trim().toLowerCase())) continue;
          this.addGoal(d.day, a.text, now);
          goals++;
        }
      }
      const have = new Set(this.weekAims(proposal.week).map((a) => a.text.trim().toLowerCase()));
      let position = this.weekAims(proposal.week).length;
      let weekAims = 0;
      for (const [i, a] of proposal.aims.entries()) {
        if (dropWeek.has(i + 1) || have.has(a.text.trim().toLowerCase())) continue;
        this.db
          .prepare('INSERT INTO week_aims (week, position, text, how, result, created_ms) VALUES (?, ?, ?, ?, NULL, ?)')
          .run(proposal.week, position++, a.text, a.how, now);
        weekAims++;
      }
      this.db.prepare("UPDATE proposals SET status = 'applied', choice = ?, decided_ms = ? WHERE id = ?").run(JSON.stringify(choice), now, id);
      return { proposal: this.proposal(id) as Proposal, days, blocks, goals, weekAims };
    })();
  }

  /** The aims for the week starting on `week` (its Monday), in order. */
  experiment(week: string): Experiment | null {
    const row = this.db.prepare('SELECT * FROM experiments WHERE week = ?').get(week) as
      (Omit<Experiment, 'dates'> & { dates: string }) | undefined;
    return row ? { ...row, dates: JSON.parse(row.dates) } : null;
  }

  scheduleExperiment(week: string, title: string, metric: Experiment['metric'], dates: string[]) {
    const answers = Object.fromEntries(dates.slice().sort().map((d) => [d, null]));
    const row = this.db.prepare('INSERT OR IGNORE INTO experiments (week, title, metric, dates) VALUES (?, ?, ?, ?)')
      .run(week, title, metric, JSON.stringify(answers));
    return row.changes ? this.experiment(week) : null;
  }

  answerExperiment(week: string, id: number, day: string, answer: 'tried' | 'skipped' | null) {
    return this.db.transaction(() => {
      const trial = this.experiment(week);
      if (!trial || trial.id !== id || !Object.hasOwn(trial.dates, day)) return null;
      trial.dates[day] = answer;
      this.db.prepare('UPDATE experiments SET dates = ? WHERE id = ?').run(JSON.stringify(trial.dates), id);
      return trial;
    }).immediate();
  }

  cancelExperiment(id: number) {
    return this.db.prepare('DELETE FROM experiments WHERE id = ?').run(id).changes > 0;
  }

  weekAims(week: string): WeekAim[] {
    const rows = this.db.prepare('SELECT * FROM week_aims WHERE week = ? ORDER BY position, id').all(week) as WeekAimRow[];
    return rows.map(weekAimFromRow);
  }

  updateWeekAim(id: number, change: { text?: string; result?: GoalResult | null }): WeekAim | null {
    const row = this.db.prepare('SELECT * FROM week_aims WHERE id = ?').get(id) as WeekAimRow | undefined;
    if (!row) return null;
    const next = { ...weekAimFromRow(row), ...change };
    this.db.prepare('UPDATE week_aims SET text = ?, result = ? WHERE id = ?').run(next.text, next.result, id);
    return next;
  }

  deleteWeekAim(id: number): boolean {
    return this.db.prepare('DELETE FROM week_aims WHERE id = ?').run(id).changes > 0;
  }

  // Projects -----------------------------------------------------------------

  /** Every project, in their order. Pass a status to see only those. */
  projects(status?: ProjectStatus): Project[] {
    const rows = (
      status
        ? this.db.prepare('SELECT * FROM projects WHERE status = ? ORDER BY position, id').all(status)
        : this.db.prepare('SELECT * FROM projects ORDER BY position, id').all()
    ) as ProjectRow[];
    return rows.map(projectFromRow);
  }

  project(id: number): Project | null {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as ProjectRow | undefined;
    return row ? projectFromRow(row) : null;
  }

  addProject(project: { name: string; color?: string | null; due?: string | null }, now = Date.now()): Project {
    const position = (this.db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM projects').get() as { next: number }).next;
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO projects (name, color, status, due_day, position, created_ms) VALUES (?, ?, 'active', ?, ?, ?)")
      .run(project.name, project.color ?? null, project.due ?? null, position, now);
    return { id: Number(lastInsertRowid), name: project.name, color: project.color ?? null, status: 'active', due: project.due ?? null, position, createdAt: now, match: [] };
  }

  updateProject(id: number, change: ProjectChange): Project | null {
    const current = this.project(id);
    if (!current) return null;
    const next: Project = {
      ...current,
      name: change.name ?? current.name,
      color: change.color === undefined ? current.color : change.color,
      status: change.status ?? current.status,
      due: change.due === undefined ? current.due : change.due,
      match: change.match === undefined ? current.match : change.match,
    };
    this.db
      .prepare('UPDATE projects SET name = ?, color = ?, status = ?, due_day = ?, match_words = ? WHERE id = ?')
      .run(next.name, next.color, next.status, next.due, next.match.length ? JSON.stringify(next.match) : null, id);
    return next;
  }

  /** Deletes a project with its sub-tasks, progress, notes, and plan. */
  deleteProject(id: number): boolean {
    return this.db.transaction(() => {
      for (const s of this.subtasks(id)) this.deleteSubtask(s.id);
      this.db.prepare('DELETE FROM project_days WHERE project_id = ?').run(id);
      return this.db.prepare('DELETE FROM projects WHERE id = ?').run(id).changes > 0;
    })();
  }

  /** Puts projects in this order; ids not listed keep their place after these. */
  reorderProjects(ids: number[]): void {
    this.db.transaction(() => {
      const rest = this.projects().filter((p) => !ids.includes(p.id)).map((p) => p.id);
      const update = this.db.prepare('UPDATE projects SET position = ? WHERE id = ?');
      [...ids, ...rest].forEach((id, i) => update.run(i + 1, id));
    })();
  }

  // Sub-tasks ----------------------------------------------------------------

  subtasks(projectId: number): Subtask[] {
    return (this.db.prepare(`${SUBTASK_SELECT} WHERE s.project_id = ? ORDER BY s.position, s.id`).all(projectId) as SubtaskRow[]).map(subtaskFromRow);
  }

  subtask(id: number): Subtask | null {
    const row = this.db.prepare(`${SUBTASK_SELECT} WHERE s.id = ?`).get(id) as SubtaskRow | undefined;
    return row ? subtaskFromRow(row) : null;
  }

  /**
   * Null when the project doesn't exist. Without a total it's a checkbox. `alreadyDone` is
   * what was finished before tracking began (slide 266 of 876): it counts toward the bar
   * but not toward any day's work.
   */
  addSubtask(projectId: number, subtask: { title: string; unit?: string | null; total?: number | null; due?: string | null; alreadyDone?: number }, now = Date.now()): Subtask | null {
    if (!this.project(projectId)) return null;
    const total = subtask.total ?? null;
    const unit = total === null ? null : (subtask.unit ?? null);
    const base = total === null ? 0 : Math.max(0, Math.min(total, Math.trunc(subtask.alreadyDone ?? 0)));
    const position = (this.db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM subtasks WHERE project_id = ?').get(projectId) as { next: number }).next;
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO subtasks (project_id, title, unit, total, base, done_ms, due_day, position, created_ms) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)')
      .run(projectId, subtask.title, unit, total, base, subtask.due ?? null, position, now);
    return { id: Number(lastInsertRowid), projectId, title: subtask.title, unit, total, done: base, doneAt: null, due: subtask.due ?? null, position };
  }

  updateSubtask(id: number, change: SubtaskChange): Subtask | null {
    const current = this.subtask(id);
    if (!current) return null;
    const total = change.total === undefined ? current.total : change.total;
    // A measured sub-task with progress can't become a checkbox: its count would mean nothing.
    if (current.total !== null && total === null && current.done !== 0) return null;
    const unit = total === null ? null : change.unit === undefined ? current.unit : change.unit;
    const title = change.title ?? current.title;
    const due = change.due === undefined ? current.due : change.due;
    this.db.prepare('UPDATE subtasks SET title = ?, unit = ?, total = ?, due_day = ? WHERE id = ?').run(title, unit, total, due, id);
    return this.subtask(id);
  }

  /** Deletes a sub-task with its progress and plan. */
  deleteSubtask(id: number): boolean {
    return this.db.transaction(() => {
      this.db.prepare('DELETE FROM progress WHERE subtask_id = ?').run(id);
      this.db.prepare('DELETE FROM targets WHERE subtask_id = ?').run(id);
      return this.db.prepare('DELETE FROM subtasks WHERE id = ?').run(id).changes > 0;
    })();
  }

  // Progress -----------------------------------------------------------------

  /**
   * Adds what you did on a measured sub-task that day (negative to correct a mistake).
   * Null if the sub-task is missing, is a checkbox, or the count would drop below zero.
   */
  addProgress(subtaskId: number, day: string, amount: number, now = Date.now()): Subtask | null {
    return this.db.transaction(() => {
      const current = this.subtask(subtaskId);
      if (!current || current.total === null || !Number.isInteger(amount) || amount === 0 || current.done + amount < 0) return null;
      this.db.prepare('INSERT INTO progress (subtask_id, day, amount, created_ms) VALUES (?, ?, ?, ?)').run(subtaskId, day, amount, now);
      return { ...current, done: current.done + amount };
    })();
  }

  /**
   * Sets what you did on a measured sub-task on one day to exactly `amount` (the evening
   * log's box), replacing that day's earlier reports. Null as for addProgress.
   */
  setProgress(subtaskId: number, day: string, amount: number, now = Date.now()): Subtask | null {
    return this.db.transaction(() => {
      const current = this.subtask(subtaskId);
      if (!current || current.total === null || !Number.isInteger(amount)) return null;
      const before = (this.db.prepare('SELECT COALESCE(SUM(amount), 0) AS sum FROM progress WHERE subtask_id = ? AND day = ?').get(subtaskId, day) as { sum: number }).sum;
      if (current.done - before + amount < 0) return null;
      this.db.prepare('DELETE FROM progress WHERE subtask_id = ? AND day = ?').run(subtaskId, day);
      if (amount !== 0) this.db.prepare('INSERT INTO progress (subtask_id, day, amount, created_ms) VALUES (?, ?, ?, ?)').run(subtaskId, day, amount, now);
      return { ...current, done: current.done - before + amount };
    })();
  }

  /** Ticks a checkbox sub-task off on a day, or un-ticks it. Null if missing or measured. */
  setSubtaskDone(subtaskId: number, done: boolean, day: string, now = Date.now()): Subtask | null {
    return this.db.transaction(() => {
      const current = this.subtask(subtaskId);
      if (!current || current.total !== null) return null;
      if (done === current.done >= 1) return current;
      // A checkbox's history is the day it was ticked; un-ticking clears it.
      this.db.prepare('DELETE FROM progress WHERE subtask_id = ?').run(subtaskId);
      this.db.prepare('UPDATE subtasks SET base = 0, done_ms = ? WHERE id = ?').run(done ? now : null, subtaskId);
      if (done) this.db.prepare('INSERT INTO progress (subtask_id, day, amount, created_ms) VALUES (?, ?, 1, ?)').run(subtaskId, day, now);
      return { ...current, done: done ? 1 : 0, doneAt: done ? now : null };
    })();
  }

  /** Progress between two days, both included, for one project or all of them. */
  progressBetween(fromDay: string, toDay: string, projectId?: number): (Progress & { projectId: number })[] {
    const rows = this.db
      .prepare(
        `SELECT p.subtask_id, p.day, p.amount, s.project_id FROM progress p JOIN subtasks s ON s.id = p.subtask_id
         WHERE p.day >= ? AND p.day <= ? ${projectId === undefined ? '' : 'AND s.project_id = ?'} ORDER BY p.day, p.id`,
      )
      .all(...(projectId === undefined ? [fromDay, toDay] : [fromDay, toDay, projectId])) as { subtask_id: number; day: string; amount: number; project_id: number }[];
    return rows.map((r) => ({ subtaskId: r.subtask_id, day: r.day, amount: r.amount, projectId: r.project_id }));
  }

  // The daily answer per project -----------------------------------------------

  projectDaysBetween(fromDay: string, toDay: string, projectId?: number): ProjectDay[] {
    const rows = this.db
      .prepare(`SELECT * FROM project_days WHERE day >= ? AND day <= ? ${projectId === undefined ? '' : 'AND project_id = ?'} ORDER BY day, project_id`)
      .all(...(projectId === undefined ? [fromDay, toDay] : [fromDay, toDay, projectId])) as { project_id: number; day: string; note: string | null; skipped: number }[];
    return rows.map((r) => ({ projectId: r.project_id, day: r.day, note: r.note, skipped: r.skipped === 1 }));
  }

  /**
   * Saves what you did on a project that day, or "nothing today". Fields left undefined
   * keep what's there; writing a note clears a skip. Null if the project doesn't exist.
   */
  setProjectDay(projectId: number, day: string, change: { note?: string | null; skipped?: boolean }, now = Date.now()): ProjectDay | null {
    if (!this.project(projectId)) return null;
    const current = this.projectDaysBetween(day, day, projectId)[0];
    const note = change.note === undefined ? (current?.note ?? null) : change.note?.trim() || null;
    const skipped = change.skipped ?? (change.note ? false : (current?.skipped ?? false));
    this.db
      .prepare(
        `INSERT INTO project_days (project_id, day, note, skipped, updated_ms) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (project_id, day) DO UPDATE SET note = excluded.note, skipped = excluded.skipped, updated_ms = excluded.updated_ms`,
      )
      .run(projectId, day, note, skipped ? 1 : 0, now);
    return { projectId, day, note, skipped };
  }

  // The plan -------------------------------------------------------------------

  targets(subtaskId: number): Target[] {
    return (this.db.prepare('SELECT * FROM targets WHERE subtask_id = ? ORDER BY day').all(subtaskId) as { subtask_id: number; day: string; amount: number }[]).map((r) => ({
      subtaskId: r.subtask_id,
      day: r.day,
      amount: r.amount,
    }));
  }

  /** Every target between two days, both included, with its project. */
  targetsBetween(fromDay: string, toDay: string, projectId?: number): (Target & { projectId: number })[] {
    const rows = this.db
      .prepare(
        `SELECT t.subtask_id, t.day, t.amount, s.project_id FROM targets t JOIN subtasks s ON s.id = t.subtask_id
         WHERE t.day >= ? AND t.day <= ? ${projectId === undefined ? '' : 'AND s.project_id = ?'} ORDER BY t.day, s.project_id, s.position`,
      )
      .all(...(projectId === undefined ? [fromDay, toDay] : [fromDay, toDay, projectId])) as { subtask_id: number; day: string; amount: number; project_id: number }[];
    return rows.map((r) => ({ subtaskId: r.subtask_id, day: r.day, amount: r.amount, projectId: r.project_id }));
  }

  /** Sets one day's target for a sub-task; 0 removes it. False if the sub-task is missing. */
  setTarget(subtaskId: number, day: string, amount: number): boolean {
    if (!this.subtask(subtaskId)) return false;
    if (amount <= 0) this.db.prepare('DELETE FROM targets WHERE subtask_id = ? AND day = ?').run(subtaskId, day);
    else
      this.db
        .prepare('INSERT INTO targets (subtask_id, day, amount) VALUES (?, ?, ?) ON CONFLICT (subtask_id, day) DO UPDATE SET amount = excluded.amount')
        .run(subtaskId, day, amount);
    return true;
  }

  /** How many days without work before an active project is flagged (Settings; default 3). */
  neglectAfterDays(): number {
    try {
      return mergeSettings(DEFAULT_SETTINGS, this.get('settings') ?? {}).projects.neglectAfterDays;
    } catch {
      return DEFAULT_SETTINGS.projects.neglectAfterDays;
    }
  }

  /** Replaces a sub-task's targets from `fromDay` on; earlier days stay as they were. */
  setTargets(subtaskId: number, fromDay: string, targets: Record<string, number>): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM targets WHERE subtask_id = ? AND day >= ?').run(subtaskId, fromDay);
      const insert = this.db.prepare('INSERT INTO targets (subtask_id, day, amount) VALUES (?, ?, ?)');
      for (const [day, amount] of Object.entries(targets)) if (day >= fromDay && amount > 0) insert.run(subtaskId, day, amount);
    })();
  }

  /** Spread remaining units only inside the previewed window. Preserve history,
   * later commitments, and the distinction between today's target and work left. */
  pacePlan(id: number, today: string, through: string, selected: string[], expected?: string, budget?: PaceBudget, now = Date.now()) {
    const run = this.db.transaction(() => {
      const task = this.subtask(id);
      if (!task || task.total === null || task.done >= task.total) return null;
      const dates = selected.slice().sort();
      const existing = this.targets(id).filter((t) => t.day >= today);
      const reserved = existing.filter((t) => t.day > through).reduce((sum, t) => sum + t.amount, 0);
      const remaining = task.total - task.done;
      const available = Math.max(0, remaining - reserved);
      const doneToday = this.progressBetween(today, today, task.projectId)
        .filter((p) => p.subtaskId === id).reduce((sum, p) => sum + p.amount, 0);
      const due = task.due ?? this.project(task.projectId)?.due ?? null;
      const reservedLate = due ? existing.filter((t) => t.day > through && t.day > due).reduce((sum, t) => sum + t.amount, 0) : 0;
      const suggestion = budget ? suggestTargets(dates, available, due, budget,
        this.planBlocksBetween(addDays(today, -1), through), now) : null;
      const rows = suggestion?.rows ?? dates.map((day, i) => ({
        day, extra: Math.floor(available / dates.length) + (i < available % dates.length ? 1 : 0),
      }));
      const targets = rows.map((row) => ({ ...row, amount: row.extra + (row.day === today ? Math.max(0, doneToday) : 0) }));
      const unscheduled = suggestion?.unscheduled ?? 0;
      const version = createHash('sha256').update(JSON.stringify([task, today, through, existing, targets, doneToday, due, budget])).digest('hex');
      const previous = existing.filter((t) => t.day <= through);
      const applied = version === expected && available > unscheduled;
      if (applied) {
        this.db.prepare('DELETE FROM targets WHERE subtask_id = ? AND day BETWEEN ? AND ?').run(id, today, through);
        const insert = this.db.prepare('INSERT INTO targets (subtask_id, day, amount) VALUES (?, ?, ?)');
        for (const t of targets) if (t.amount > 0) insert.run(id, t.day, t.amount);
      }
      return { version, applied, previous, remaining, reserved, available, doneToday, targets, unit: task.unit,
        due, unscheduled, reservedLate, afterDeadline: suggestion?.afterDeadline ?? 0 };
    });
    return expected === undefined ? run() : run.immediate();
  }

  /** Creates a checked plan (see projectPlan.ts) in one go: all of it, or nothing. */
  createProjectFromPlan(plan: NewProjectPlan, today: string, now = Date.now()): Project {
    return this.db.transaction(() => {
      const project = this.addProject({ name: plan.name, color: plan.color, due: plan.due }, now);
      for (const s of plan.subtasks) this.addPlannedSubtask(project.id, s, today, now);
      return project;
    })();
  }

  /**
   * Applies a checked re-plan: sub-tasks with an id get their details updated and their
   * targets from today on replaced; the others are added. Progress is never touched.
   */
  applyPlan(projectId: number, plan: Replan, today: string, now = Date.now()): boolean {
    return this.db.transaction(() => {
      if (!this.project(projectId)) return false;
      if (plan.due !== undefined) this.updateProject(projectId, { due: plan.due });
      for (const s of plan.subtasks) {
        if (s.id === undefined) {
          this.addPlannedSubtask(projectId, s, today, now);
          continue;
        }
        if (this.subtask(s.id)?.projectId !== projectId) throw new Error(`Sub-task ${s.id} isn't in project ${projectId}`);
        this.updateSubtask(s.id, { title: s.title, unit: s.unit, total: s.total, due: s.due });
        this.setTargets(s.id, today, s.targets);
      }
      return true;
    })();
  }

  private addPlannedSubtask(projectId: number, s: PlannedSubtask, today: string, now: number): void {
    const added = this.addSubtask(projectId, { title: s.title, unit: s.unit, total: s.total, due: s.due, alreadyDone: s.alreadyDone ?? 0 }, now);
    if (added) this.setTargets(added.id, today, s.targets);
  }

  /**
   * Everything about a project as of `today`: progress, pace, plan, and whether it's
   * been neglected. History older than `historyDays` isn't read.
   */
  projectOverview(id: number, today: string, neglectAfterDays: number, historyDays = 120): ProjectOverview | null {
    const project = this.project(id);
    if (!project) return null;
    const from = new Date(Date.parse(`${today}T12:00:00`) - historyDays * 86_400_000).toLocaleDateString('en-CA');
    return overview(
      project,
      this.subtasks(id),
      this.progressBetween(from, today, id),
      this.targetsBetween('0000-01-01', '9999-12-31', id),
      this.projectDaysBetween(from, today, id),
      today,
      neglectAfterDays,
    );
  }

  projectOverviews(today: string, neglectAfterDays: number, status?: ProjectStatus): ProjectOverview[] {
    return this.projects(status).flatMap((p) => this.projectOverview(p.id, today, neglectAfterDays) ?? []);
  }

  // Reminders --------------------------------------------------------------

  reminders(): Reminder[] {
    return (this.db.prepare('SELECT * FROM reminders ORDER BY id').all() as ReminderRow[]).map(reminderFromRow);
  }

  reminder(id: number): Reminder | null {
    const row = this.db.prepare('SELECT * FROM reminders WHERE id = ?').get(id) as ReminderRow | undefined;
    return row ? reminderFromRow(row) : null;
  }

  /** A new reminder starts counting from now, so it never fires for a time already past. */
  addReminder(text: string, schedule: ReminderSchedule, enabled = true, now = Date.now()): Reminder {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO reminders (text, schedule, enabled, last_fired_ms, created_ms) VALUES (?, ?, ?, NULL, ?)')
      .run(text, JSON.stringify(schedule), enabled ? 1 : 0, now);
    return { id: Number(lastInsertRowid), text, schedule, enabled, lastFiredAt: null, createdAt: now };
  }

  /** Changing the schedule or switching it back on also starts counting from now. */
  updateReminder(id: number, change: { text?: string; schedule?: ReminderSchedule; enabled?: boolean }, now = Date.now()): Reminder | null {
    const current = this.reminder(id);
    if (!current) return null;
    const restart = change.schedule !== undefined || (change.enabled === true && !current.enabled);
    const next = {
      text: change.text ?? current.text,
      schedule: change.schedule ?? current.schedule,
      enabled: change.enabled ?? current.enabled,
      lastFiredAt: restart ? now : current.lastFiredAt,
    };
    this.db
      .prepare('UPDATE reminders SET text = ?, schedule = ?, enabled = ?, last_fired_ms = ? WHERE id = ?')
      .run(next.text, JSON.stringify(next.schedule), next.enabled ? 1 : 0, next.lastFiredAt, id);
    return { ...current, ...next };
  }

  deleteReminder(id: number): boolean {
    this.db.prepare('DELETE FROM reminder_fires WHERE reminder_id = ?').run(id);
    return this.db.prepare('DELETE FROM reminders WHERE id = ?').run(id).changes > 0;
  }

  markFired(id: number, at: number): void {
    this.db.prepare('UPDATE reminders SET last_fired_ms = ? WHERE id = ?').run(at, id);
  }

  /** Records a notification about to show, and returns the key its Done button reports back with. */
  addReminderFire(reminderId: number, slot: number, shownAt: number): string {
    const key = randomBytes(16).toString('hex');
    this.db.prepare('INSERT INTO reminder_fires (reminder_id, key, slot_ms, shown_ms) VALUES (?, ?, ?, ?)').run(reminderId, key, slot, shownAt);
    return key;
  }

  /** Done was pressed. The first press counts. False for a key that isn't known (the reminder was deleted). */
  markReminderDone(key: string, at: number): boolean {
    return this.db.prepare('UPDATE reminder_fires SET done_ms = COALESCE(done_ms, ?) WHERE key = ?').run(at, key).changes > 0;
  }

  /** Notifications that were due from `from` up to `to`, oldest first. */
  reminderFires(from: number, to: number): ReminderFire[] {
    const rows = this.db
      .prepare('SELECT reminder_id, slot_ms, shown_ms, done_ms FROM reminder_fires WHERE slot_ms >= ? AND slot_ms < ? ORDER BY slot_ms, id')
      .all(from, to) as { reminder_id: number; slot_ms: number; shown_ms: number; done_ms: number | null }[];
    return rows.map((r) => ({ reminderId: r.reminder_id, slot: r.slot_ms, shownAt: r.shown_ms, doneAt: r.done_ms }));
  }

  // Health -----------------------------------------------------------------

  foods(day: string): FoodEntry[] {
    return (this.db.prepare('SELECT * FROM food_entries WHERE day = ? ORDER BY created_ms, id').all(day) as FoodRow[]).map(foodFromRow);
  }

  /** Calories and protein per day, for days with anything logged. */
  foodTotalsBetween(from: string, to: string): { day: string; calories: number; protein: number; items: number }[] {
    return this.db
      .prepare(
        `SELECT day, COALESCE(SUM(calories), 0) AS calories, COALESCE(SUM(protein_g), 0) AS protein, COUNT(*) AS items
         FROM food_entries WHERE day BETWEEN ? AND ? GROUP BY day ORDER BY day`,
      )
      .all(from, to) as { day: string; calories: number; protein: number; items: number }[];
  }

  /** What you've eaten lately, newest first, one per name: to log again with a click. */
  recentFoods(limit = 12): Omit<FoodEntry, 'id' | 'day' | 'at'>[] {
    const rows = this.db
      .prepare(
        `SELECT f.* FROM food_entries f
         JOIN (SELECT LOWER(name) AS k, MAX(id) AS id FROM food_entries GROUP BY LOWER(name)) latest ON latest.id = f.id
         ORDER BY f.created_ms DESC, f.id DESC LIMIT ?`,
      )
      .all(limit) as FoodRow[];
    return rows.map(foodFromRow).map(({ id: _id, day: _day, at: _at, ...rest }) => rest);
  }

  addFood(food: NewFood, now = Date.now()): FoodEntry {
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO food_entries (day, meal, name, calories, protein_g, carbs_g, fat_g, created_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(food.day, food.meal, food.name, food.calories, food.protein, food.carbs, food.fat, now);
    return { id: Number(lastInsertRowid), ...food, at: now };
  }

  deleteFood(id: number): boolean {
    return this.db.prepare('DELETE FROM food_entries WHERE id = ?').run(id).changes > 0;
  }

  weighIns(from: string, to: string): WeighIn[] {
    return (this.db.prepare('SELECT * FROM weigh_ins WHERE day BETWEEN ? AND ? ORDER BY day').all(from, to) as WeighInRow[]).map(weighInFromRow);
  }

  /** One a day: weighing again the same day replaces it. */
  setWeighIn(w: Omit<WeighIn, 'at'>, now = Date.now()): WeighIn {
    this.db
      .prepare(
        `INSERT INTO weigh_ins (day, weight_kg, body_fat_pct, waist_cm, note, updated_ms) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (day) DO UPDATE SET weight_kg = excluded.weight_kg, body_fat_pct = excluded.body_fat_pct,
           waist_cm = excluded.waist_cm, note = CASE WHEN ? THEN excluded.note ELSE note END, updated_ms = excluded.updated_ms`,
      )
      .run(w.day, w.weight, w.bodyFat, w.waist, w.note ?? null, now, w.note === undefined ? 0 : 1);
    return weighInFromRow(this.db.prepare('SELECT * FROM weigh_ins WHERE day = ?').get(w.day) as WeighInRow);
  }

  deleteWeighIn(day: string): boolean {
    return this.db.prepare('DELETE FROM weigh_ins WHERE day = ?').run(day).changes > 0;
  }

  // Exercise ---------------------------------------------------------------

  private withSets(rows: WorkoutRow[]): Workout[] {
    if (!rows.length) return [];
    const sets = this.db
      .prepare(`SELECT * FROM workout_sets WHERE workout_id IN (${rows.map(() => '?').join()}) ORDER BY position, set_no, id`)
      .all(...rows.map((r) => r.id)) as SetRow[];
    return rows.map((r) => ({
      id: r.id,
      day: r.day,
      start: r.start_ms,
      name: r.name,
      kind: r.kind,
      minutes: r.minutes,
      calories: r.calories,
      note: r.note,
      source: r.source,
      externalId: r.external_id,
      planDayId: r.plan_day_id ?? null,
      ...(r.finished ? { finished: true } : {}),
      sets: sets.filter((s) => s.workout_id === r.id).map(setFromRow),
    }));
  }

  workouts(day: string): Workout[] {
    return this.withSets(this.db.prepare('SELECT * FROM workouts WHERE day = ? ORDER BY COALESCE(start_ms, created_ms), id').all(day) as WorkoutRow[]);
  }

  openWorkouts(day: string) {
    return this.db.prepare(`SELECT w.plan_day_id AS planDayId, w.name, COUNT(s.id) AS sets
      FROM workouts w JOIN workout_sets s ON s.workout_id = w.id JOIN plan_days d ON w.plan_day_id = d.id
      WHERE w.day = ? AND w.source = 'manual' AND w.finished = 0
      GROUP BY w.id ORDER BY w.created_ms DESC`).all(day) as { planDayId: number; name: string; sets: number }[];
  }

  workoutTiming(id: number) {
    return this.db.prepare(`SELECT id, name, day, source, start_ms AS start, minutes, created_ms AS created, finished,
      EXISTS(SELECT 1 FROM entries WHERE workout_id = workouts.id) AS linked
      FROM workouts WHERE id = ?`).get(id) as {
        id: number; name: string; day: string; source: string; start: number | null; minutes: number | null;
        created: number; finished: number; linked: number;
      } | undefined;
  }

  workout(id: number): Workout | null {
    return this.withSets(this.db.prepare('SELECT * FROM workouts WHERE id = ?').all(id) as WorkoutRow[])[0] ?? null;
  }

  hasWorkout(source: string, externalId: string): boolean {
    return this.db.prepare('SELECT 1 FROM workouts WHERE source = ? AND external_id = ?').get(source, externalId) !== undefined;
  }

  addWorkout(w: NewWorkout, now = Date.now()): Workout {
    const { lastInsertRowid } = this.db
      .prepare(`INSERT INTO workouts (id, day, start_ms, name, kind, minutes, calories, note, source, external_id, plan_day_id, created_ms) VALUES (${nextPcId('workouts')}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(w.day, w.start, w.name, w.kind, w.minutes, w.calories, w.note, w.source, w.externalId, w.planDayId ?? null, now);
    return { id: Number(lastInsertRowid), ...w, planDayId: w.planDayId ?? null, sets: [] };
  }

  updateWorkout(id: number, change: WorkoutChange): Workout | null {
    const current = this.workout(id);
    if (!current) return null;
    const next = { ...current, ...change };
    this.db
      .prepare('UPDATE workouts SET name = ?, kind = ?, minutes = ?, calories = ?, note = ?, start_ms = ? WHERE id = ?')
      .run(next.name, next.kind, next.minutes, next.calories, next.note, next.start, id);
    return this.workout(id);
  }

  /** Check the destination and save the move, linked entries, sync queue and details together. */
  editWorkout(id: number, move: { day?: string; planDay?: PlanDay | null }, change: WorkoutChange,
    options: { finished?: boolean; addToTimeline?: boolean } = {}): Workout | null | { conflict: string } {
    return this.db.transaction(() => {
      const w = this.workout(id);
      if (!w) return null;
      const timing = change.start !== undefined || change.minutes !== undefined;
      if (w.source !== 'manual' && (timing || options.finished !== undefined || options.addToTimeline)) {
        return { conflict: 'Edit the timing in the app that recorded this workout.' };
      }
      const start = change.start === undefined ? (w.start === null ? null : w.start + dayShift(w.day, move.day ?? w.day)) : change.start;
      const minutes = change.minutes === undefined ? w.minutes : change.minutes;
      const linked = this.workoutTiming(id)?.linked;
      const updateSlot = w.source === 'manual' && ((linked && (timing || move.day !== undefined)) || options.addToTimeline);
      if (updateSlot && (start === null || !minutes)) return { conflict: 'Linked exercise time needs a start and duration.' };
      const end = start !== null && minutes ? start + Math.round(minutes * 60000) : null;
      if (updateSlot && this.db.prepare(`SELECT 1 FROM entries WHERE category = 'exercise' AND workout_id IS NOT ?
          AND start_ms < ? AND end_ms > ? LIMIT 1`).get(id, end, start)) {
        return { conflict: 'Exercise time already covers part of this session. Check the timeline or save without adding a new entry.' };
      }
      if (move.day !== undefined || move.planDay !== undefined) {
        const day = move.day ?? w.day;
        const planDayId = move.planDay === undefined ? w.planDayId : move.planDay?.id;
        const there = planDayId && this.workouts(day).find((other) => other.id !== id && other.planDayId === planDayId);
        if (there) return { conflict: `${there.name} is already logged on ${day}` };
        this.moveWorkout(id, move);
      }
      const finished = move.planDay === null ? false : options.finished;
      if (finished !== undefined) this.db.prepare('UPDATE workouts SET finished = ? WHERE id = ?').run(Number(finished), id);
      if (timing && (start !== w.start || minutes !== w.minutes)) this.db.prepare('DELETE FROM workout_heart WHERE workout_id = ?').run(id);
      if (updateSlot) {
        if (linked) this.db.prepare('UPDATE entries SET start_ms = ?, end_ms = ? WHERE workout_id = ?').run(start, end, id);
        else this.db.prepare(`INSERT INTO entries (start_ms, end_ms, label, category, created_ms, workout_id)
          VALUES (?, ?, ?, 'exercise', ?, ?)`).run(start, end, change.name ?? w.name, Date.now(), id);
      }
      return this.updateWorkout(id, change);
    }).immediate();
  }

  /** One tap may reach the tracker twice if the reply was lost. Check its receipt
   * before the set count, which will already have advanced on a successful retry. */
  logPlannedSet(exercise: PlanExercise, input: {
    date: string; weight: number; reps: number; requestId?: string; expectedSets?: number;
    formReset?: boolean; note?: string | null;
  }, now: number): { workoutId: number; replayed: boolean } | { conflict: string } {
    const { date, weight, reps, requestId, expectedSets, formReset, note } = input;
    const fingerprint = requestId && createHash('sha256').update(JSON.stringify({
      date, exerciseId: exercise.id, weight, reps, expectedSets, formReset, note,
    })).digest('hex');
    return this.db.transaction(() => {
      let workout = this.planWorkout(date, exercise.dayId);
      if (requestId) {
        const receipt = this.db.prepare('SELECT fingerprint, workout_id FROM training_set_receipts WHERE request_id = ?')
          .get(requestId) as { fingerprint: string; workout_id: number } | undefined;
        if (receipt) {
          if (receipt.fingerprint !== fingerprint || receipt.workout_id !== workout?.id) {
            return { conflict: 'This set was already saved. Refresh to see the current workout.' };
          }
          return { workoutId: workout.id, replayed: true };
        }
      }
      if (workout?.finished) return { conflict: 'This workout is finished. Reopen it before logging another set.' };
      const names = new Set([exercise.name, ...exercise.aliases].map((name) => name.toLowerCase()));
      const existing = workout?.sets.filter((s) => names.has(s.exercise.toLowerCase())) ?? [];
      if (expectedSets !== undefined && expectedSets !== existing.length) {
        return { conflict: 'The set count changed. Refresh to check the last set before logging another.' };
      }
      if (!workout) {
        const planDay = this.planDays().find((d) => d.id === exercise.dayId);
        workout = this.addWorkout({ day: date, start: null, name: planDay?.name ?? 'Workout', kind: 'strength', minutes: null, calories: null, note: null, source: 'manual', externalId: null, planDayId: exercise.dayId }, now);
      }
      const name = existing[0]?.exercise ?? exercise.name;
      this.addSets(workout.id, name, [{ reps, weight: weight === 0 && exercise.bodyweight ? null : weight, rpe: null, seconds: null, distance: null }]);
      if (formReset !== undefined || note !== undefined) this.setExerciseLog(workout.id, name, input);
      if (requestId) this.db.prepare('INSERT INTO training_set_receipts (request_id, fingerprint, workout_id) VALUES (?, ?, ?)').run(requestId, fingerprint, workout.id);
      return { workoutId: workout.id, replayed: false };
    }).immediate();
  }

  deleteWorkout(id: number): boolean {
    return this.db.transaction(() => {
      const removed = this.db.prepare(`INSERT INTO deleted_workouts (id, created_ms) SELECT id, created_ms FROM workouts WHERE id = ?
        ON CONFLICT (id) DO UPDATE SET created_ms = excluded.created_ms, acknowledged = 0`).run(id);
      if (!removed.changes) return false;
      this.db.prepare('DELETE FROM entries WHERE workout_id = ?').run(id);
      this.db.prepare('DELETE FROM workout_heart WHERE workout_id = ?').run(id);
      this.db.prepare('DELETE FROM workout_sets WHERE workout_id = ?').run(id);
      this.db.prepare('DELETE FROM exercise_logs WHERE workout_id = ?').run(id);
      // A correction still waiting would change it on the phone, and the next pull bring it back.
      const waiting = fixesFrom(this.get(SET_FIXES_KEY));
      if (waiting.some((f) => f.workoutId === id)) this.set(SET_FIXES_KEY, waiting.filter((f) => f.workoutId !== id));
      return this.db.prepare('DELETE FROM workouts WHERE id = ?').run(id).changes > 0;
    }).immediate();
  }

  /** Keeps a correction to a workout logged on the phone until the gym app takes it (gymSync.ts). */
  private queueForGym(fix: SetFix): void {
    this.set(SET_FIXES_KEY, queueFix(fixesFrom(this.get(SET_FIXES_KEY)), fix));
  }

  /**
   * Adds sets of one exercise to a workout, after any sets of it already there. For a workout
   * logged on the phone, they also wait for the gym app to take them.
   */
  addSets(workoutId: number, exercise: string, sets: readonly NewSet[]): Workout | null {
    const workout = this.workout(workoutId);
    if (!workout) return null;
    this.db.transaction(() => {
      const same = this.db
        .prepare('SELECT MIN(position) AS position, MAX(set_no) AS setNo, MIN(exercise) AS name FROM workout_sets WHERE workout_id = ? AND exercise = ? COLLATE NOCASE')
        .get(workoutId, exercise) as { position: number | null; setNo: number | null; name: string | null };
      // More of an exercise already in the workout keeps the name it has there.
      if (same.name) exercise = same.name;
      const position = same.position ?? ((this.db.prepare('SELECT MAX(position) AS p FROM workout_sets WHERE workout_id = ?').get(workoutId) as { p: number | null }).p ?? 0) + 1;
      const insert = this.db.prepare(
        `INSERT INTO workout_sets (id, workout_id, position, exercise, set_no, reps, weight_kg, rpe, seconds, distance_m, flag) VALUES (${nextPcId('workout_sets')}, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const added = sets.map((s, i): FixedSet => {
        const { lastInsertRowid } = insert.run(workoutId, position, exercise, (same.setNo ?? 0) + i + 1, s.reps, s.weight, s.rpe, s.seconds, s.distance, s.flag ?? null);
        return {
          num: Number(lastInsertRowid), exercise, weight: s.weight, reps: s.reps,
          ...(s.rpe !== null ? { rpe: s.rpe } : {}), ...(s.seconds !== null ? { seconds: s.seconds } : {}), ...(s.distance !== null ? { distance: s.distance } : {}),
        };
      });
      if (workout.source === 'gym' && added.length) this.queueForGym({ workoutId, sets: added, removed: [] });
    })();
    return this.workout(workoutId);
  }

  /** The Log and Training screens use the same renumbering and sync queue as the correction editor. */
  deleteSet(id: number): Workout | null {
    return this.db.transaction(() => {
      const row = this.db.prepare('SELECT workout_id, exercise FROM workout_sets WHERE id = ?').get(id) as { workout_id: number; exercise: string } | undefined;
      return row ? this.fixSets(row.workout_id, row.exercise, [], [id]) : null;
    }).immediate();
  }

  /**
   * Corrects one exercise's sets in a workout: changes weights and reps, adds a missed set
   * (id null), removes extra ones. For a workout logged on the phone, the correction also waits
   * for the gym app to take it (gymSync.ts).
   */
  fixSets(workoutId: number, exercise: string, sets: readonly { id: number | null; weight: number | null; reps: number }[], removed: readonly number[]): Workout | null {
    const workout = this.workout(workoutId);
    if (!workout) return null;
    this.db.transaction(() => {
      // Sets added here keep to the PC's own ids, so they never meet one the phone gives.
      let next = (this.db.prepare(`SELECT ${nextPcId('workout_sets')} AS n`).get() as { n: number }).n;
      const fix: SetFix = { workoutId, sets: sets.map((s) => ({ num: s.id ?? next++, exercise, weight: s.weight, reps: s.reps })), removed: [...removed] };
      const before: FixableSet[] = workout.sets.map(({ id, flag, ...s }) => ({ ...s, num: id, flag: flag ?? null, at: null }));
      const known = new Set(before.map((s) => s.num));
      const after = applySetFix(before, fix);
      const drop = this.db.prepare('DELETE FROM workout_sets WHERE id = ? AND workout_id = ?');
      for (const id of removed) drop.run(id, workoutId);
      const update = this.db.prepare('UPDATE workout_sets SET reps = ?, weight_kg = ?, flag = ?, set_no = ? WHERE id = ?');
      const insert = this.db.prepare('INSERT INTO workout_sets (id, workout_id, position, exercise, set_no, reps, weight_kg) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const s of after) {
        if (known.has(s.num)) update.run(s.reps, s.weight, s.flag, s.setNo, s.num);
        else insert.run(s.num, workoutId, s.position, s.exercise, s.setNo, s.reps, s.weight);
      }
      if (workout.source === 'gym') this.queueForGym(fix);
    })();
    return this.workout(workoutId);
  }

  /**
   * Corrects which date a workout was on, and which day of the plan it was (null for none).
   * Its times, and the time slot logged from it, move to the new date at the same time of day.
   */
  moveWorkout(id: number, change: { day?: string; planDay?: PlanDay | null }): Workout | null {
    const w = this.workout(id);
    if (!w) return null;
    const day = change.day ?? w.day;
    const shift = dayShift(w.day, day);
    this.db.transaction(() => {
      this.db.prepare('UPDATE workouts SET day = ?, start_ms = start_ms + ? WHERE id = ?').run(day, shift, id);
      if (change.planDay !== undefined) {
        this.db.prepare('UPDATE workouts SET plan_day_id = ?, name = ? WHERE id = ?').run(change.planDay?.id ?? null, change.planDay?.name ?? w.name, id);
      }
      if (shift) {
        this.db.prepare('UPDATE workout_sets SET logged_ms = logged_ms + ? WHERE workout_id = ?').run(shift, id);
        this.db.prepare('UPDATE entries SET start_ms = start_ms + ?, end_ms = end_ms + ? WHERE workout_id = ?').run(shift, shift, id);
        // The band's reading was of the wrong day; its next sync reads the right one.
        this.db.prepare('DELETE FROM workout_heart WHERE workout_id = ?').run(id);
      }
      if (w.source === 'gym') {
        const fix: SetFix = {
          workoutId: id, sets: [], removed: [],
          ...(change.day !== undefined ? { day } : {}),
          ...(change.planDay !== undefined ? { planDay: { num: change.planDay?.id ?? null, name: change.planDay?.name ?? null } } : {}),
        };
        this.queueForGym(fix);
      }
    })();
    return this.workout(id);
  }

  /** The workout an earlier import saved under this id. */
  importedWorkout(source: string, externalId: string): Workout | null {
    return this.withSets(this.db.prepare('SELECT * FROM workouts WHERE source = ? AND external_id = ?').all(source, externalId) as WorkoutRow[])[0] ?? null;
  }

  /**
   * Saves imported workouts in one go: new ones are added, and one already imported
   * (`replaces`) takes the file's name, kind, minutes, calories, and sets. Its note stays
   * unless the file has one.
   */
  saveImported(list: readonly { workout: NewWorkout; exercises: { name: string; sets: NewSet[] }[]; replaces?: number | null }[], now = Date.now()): { added: number; updated: number } {
    return this.db.transaction(() => {
      let added = 0;
      let updated = 0;
      for (const { workout, exercises, replaces } of list) {
        let id: number;
        if (replaces) {
          this.db.prepare('DELETE FROM workout_sets WHERE workout_id = ?').run(replaces);
          this.db
            .prepare('UPDATE workouts SET name = ?, kind = ?, minutes = ?, calories = ?, start_ms = ?, note = COALESCE(?, note) WHERE id = ?')
            .run(workout.name, workout.kind, workout.minutes, workout.calories, workout.start, workout.note, replaces);
          id = replaces;
          updated++;
        } else {
          id = this.addWorkout(workout, now).id;
          added++;
        }
        for (const e of exercises) this.addSets(id, e.name, e.sets);
      }
      return { added, updated };
    })();
  }

  /** Sessions, minutes, and volume (reps × kg) per day, for days with a workout. */
  workoutTotalsBetween(from: string, to: string): { day: string; sessions: number; minutes: number; volume: number }[] {
    return this.db
      .prepare(
        `SELECT w.day, COUNT(*) AS sessions, COALESCE(SUM(w.minutes), 0) AS minutes,
           COALESCE(SUM((SELECT SUM(reps * weight_kg) FROM workout_sets s WHERE s.workout_id = w.id)), 0) AS volume
         FROM workouts w WHERE w.day BETWEEN ? AND ? GROUP BY w.day ORDER BY w.day`,
      )
      .all(from, to) as { day: string; sessions: number; minutes: number; volume: number }[];
  }

  /** Exercises done lately, most recent first, as last spelled. */
  recentExercises(limit = 12, through = '9999-12-31'): string[] {
    return (
      this.db
        .prepare(
          `SELECT s.exercise, MAX(w.day || printf('%012d', s.id)) AS k FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
           WHERE w.day <= ? GROUP BY LOWER(s.exercise) ORDER BY k DESC LIMIT ?`,
        )
        .all(through, limit) as { exercise: string }[]
    ).map((r) => r.exercise);
  }

  exerciseHistory(names: readonly string[], through = '9999-12-31'): ExerciseHistory[] {
    return names.flatMap((name) => {
      const rows = this.db
        .prepare(
          `SELECT s.*, w.day FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
           WHERE s.exercise = ? COLLATE NOCASE AND w.day <= ? ORDER BY w.day, s.workout_id, s.set_no`,
        )
        .all(name, through) as (SetRow & { day: string })[];
      const last = rows.at(-1);
      if (!last) return [];
      let best: ExerciseHistory['best'] = null;
      for (const r of rows) {
        if (r.weight_kg !== null && (!best || r.weight_kg > best.weight || (r.weight_kg === best.weight && (r.reps ?? 0) > (best.reps ?? 0)))) {
          best = { weight: r.weight_kg, reps: r.reps, day: r.day };
        }
      }
      return [{
        exercise: last.exercise,
        best,
        lastDay: last.day,
        lastSets: rows.filter((r) => r.workout_id === last.workout_id).map((r) => plainSet(setFromRow(r))),
        times: new Set(rows.map((r) => r.workout_id)).size,
      }];
    });
  }

  // Training plan ----------------------------------------------------------

  planDays(): PlanDay[] {
    return this.db.prepare('SELECT id, name, position, note, alternative_to AS alternativeTo FROM plan_days ORDER BY position, id').all() as PlanDay[];
  }

  planExercises({ all = false } = {}): PlanExercise[] {
    const rows = this.db.prepare(`SELECT * FROM plan_exercises ${all ? '' : 'WHERE active = 1'} ORDER BY day_id, position, id`).all() as PlanExerciseRow[];
    const goals = this.db.prepare('SELECT plan_exercise_id AS id, day, weight_kg AS weight FROM exercise_goals ORDER BY day').all() as { id: number; day: string; weight: number }[];
    return rows.map((r) => {
      let aliases: string[] = [];
      try {
        const parsed = JSON.parse(r.aliases) as unknown;
        if (Array.isArray(parsed)) aliases = parsed.filter((a): a is string => typeof a === 'string');
      } catch {
        // A broken list is no aliases.
      }
      return {
        id: r.id, dayId: r.day_id, position: r.position, name: r.name, aliases, sets: r.sets, repMin: r.rep_min, repMax: r.rep_max, step: r.step_kg,
        laterSlot: r.later_slot === 1, perHand: r.per_hand === 1, perSide: r.per_side === 1, bodyweight: r.bodyweight === 1, note: r.note, active: r.active === 1,
        goals: goals.filter((g) => g.id === r.id).map(({ day, weight }) => ({ day, weight })),
      };
    });
  }

  planExercise(id: number): PlanExercise | null {
    return this.planExercises({ all: true }).find((e) => e.id === id) ?? null;
  }

  addPlanExercise(e: Omit<PlanExercise, 'id' | 'position' | 'active' | 'goals'> & { goals?: { day: string; weight: number }[] }, now = Date.now()): PlanExercise {
    return this.db.transaction(() => {
      const position = ((this.db.prepare('SELECT MAX(position) AS p FROM plan_exercises WHERE day_id = ?').get(e.dayId) as { p: number | null }).p ?? 0) + 1;
      const { lastInsertRowid } = this.db
        .prepare('INSERT INTO plan_exercises (day_id, position, name, aliases, sets, rep_min, rep_max, step_kg, later_slot, per_hand, per_side, bodyweight, note, active, created_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)')
        .run(e.dayId, position, e.name, JSON.stringify(e.aliases), e.sets, e.repMin, e.repMax, e.step, e.laterSlot ? 1 : 0, e.perHand ? 1 : 0, e.perSide ? 1 : 0, e.bodyweight ? 1 : 0, e.note, now);
      const id = Number(lastInsertRowid);
      for (const g of e.goals ?? []) this.setExerciseGoal(id, g.day, g.weight);
      return this.planExercise(id) as PlanExercise;
    })();
  }

  updatePlanExercise(id: number, change: PlanExerciseChange): PlanExercise | null {
    const current = this.planExercise(id);
    if (!current) return null;
    const e = { ...current, ...change };
    this.db
      .prepare('UPDATE plan_exercises SET day_id = ?, position = ?, name = ?, aliases = ?, sets = ?, rep_min = ?, rep_max = ?, step_kg = ?, later_slot = ?, per_hand = ?, per_side = ?, bodyweight = ?, note = ?, active = ? WHERE id = ?')
      .run(e.dayId, e.position, e.name, JSON.stringify(e.aliases), e.sets, e.repMin, e.repMax, e.step, e.laterSlot ? 1 : 0, e.perHand ? 1 : 0, e.perSide ? 1 : 0, e.bodyweight ? 1 : 0, e.note, e.active ? 1 : 0, id);
    return this.planExercise(id);
  }

  /** A goal weight at a checkpoint; null removes it. */
  setExerciseGoal(id: number, day: string, weight: number | null): void {
    if (weight === null) this.db.prepare('DELETE FROM exercise_goals WHERE plan_exercise_id = ? AND day = ?').run(id, day);
    else this.db.prepare('INSERT INTO exercise_goals (plan_exercise_id, day, weight_kg) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET weight_kg = excluded.weight_kg').run(id, day, weight);
  }

  checkpoints(): CheckpointDay[] {
    return this.db.prepare('SELECT day, label FROM checkpoints ORDER BY day').all() as CheckpointDay[];
  }

  setCheckpoint(day: string, label: string): void {
    this.db.prepare('INSERT INTO checkpoints (day, label) VALUES (?, ?) ON CONFLICT DO UPDATE SET label = excluded.label').run(day, label);
  }

  bodyGoals(): BodyGoal[] {
    return this.db.prepare('SELECT day, weight_kg AS weight, lean_kg AS lean FROM body_goals ORDER BY day').all() as BodyGoal[];
  }

  setBodyGoal(goal: BodyGoal): void {
    this.db.prepare('INSERT INTO body_goals (day, weight_kg, lean_kg) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET weight_kg = excluded.weight_kg, lean_kg = excluded.lean_kg').run(goal.day, goal.weight, goal.lean);
  }

  /** Every set done under any of these names (case aside), oldest first, with its workout. */
  trainingSets(names: readonly string[]): TrainingSet[] {
    if (!names.length) return [];
    const rows = this.db
      .prepare(
        `SELECT s.id AS setId, s.workout_id AS workoutId, w.day, w.plan_day_id AS planDayId, w.source, s.exercise, s.set_no AS setNo,
           s.reps, s.weight_kg AS weight, s.flag, COALESCE(l.form_reset, 0) AS formReset, l.note
         FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
         LEFT JOIN exercise_logs l ON l.workout_id = s.workout_id AND l.exercise = s.exercise
         WHERE LOWER(s.exercise) IN (${names.map(() => '?').join()})
         ORDER BY w.day, COALESCE(w.start_ms, w.created_ms), s.workout_id, s.position, s.set_no, s.id`,
      )
      .all(...names.map((n) => n.toLowerCase())) as (Omit<TrainingSet, 'formReset'> & { formReset: number })[];
    return rows.map((r) => ({ ...r, formReset: r.formReset === 1 }));
  }

  /** Every set of every strength workout, for the strength score (strength.ts). */
  strengthSets(): { day: string; exercise: string; weight: number | null; reps: number | null; flag: string | null }[] {
    return this.db
      .prepare(
        `SELECT w.day, s.exercise, s.weight_kg AS weight, s.reps, s.flag FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
         WHERE w.kind = 'strength' ORDER BY w.day, s.id`,
      )
      .all() as { day: string; exercise: string; weight: number | null; reps: number | null; flag: string | null }[];
  }

  /** A form reset or a note on one exercise in a workout. */
  setExerciseLog(workoutId: number, exercise: string, change: { formReset?: boolean; note?: string | null }): void {
    const current = this.db.prepare('SELECT form_reset, note FROM exercise_logs WHERE workout_id = ? AND exercise = ?').get(workoutId, exercise) as { form_reset: number; note: string | null } | undefined;
    const formReset = change.formReset ?? current?.form_reset === 1;
    const note = change.note !== undefined ? change.note : (current?.note ?? null);
    this.db
      .prepare('INSERT INTO exercise_logs (workout_id, exercise, form_reset, note) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET form_reset = excluded.form_reset, note = excluded.note')
      .run(workoutId, exercise, formReset ? 1 : 0, note);
  }

  /** The workout on a day done as a plan day, if there is one. */
  planWorkout(day: string, planDayId: number): Workout | null {
    return this.withSets(this.db.prepare('SELECT * FROM workouts WHERE day = ? AND plan_day_id = ? ORDER BY id LIMIT 1').all(day, planDayId) as WorkoutRow[])[0] ?? null;
  }

  /** Sets flagged as likely typos, newest first. */
  flaggedSets(): (WorkoutSet & { day: string; workoutId: number })[] {
    const rows = this.db
      .prepare("SELECT s.*, w.day FROM workout_sets s JOIN workouts w ON w.id = s.workout_id WHERE s.flag = 'outlier' ORDER BY w.day DESC, s.id")
      .all() as (SetRow & { day: string })[];
    return rows.map((r) => ({ ...setFromRow(r), day: r.day, workoutId: r.workout_id }));
  }

  /** 'kept' when a flagged set was right after all; 'outlier' flags it again. */
  setSetFlag(id: number, flag: string | null): boolean {
    return this.db.prepare('UPDATE workout_sets SET flag = ? WHERE id = ?').run(flag, id).changes > 0;
  }

  /** Days with a strength workout, and how many, between two days. */
  strengthDays(from: string, to: string): { day: string; sessions: number }[] {
    return this.db
      .prepare(`SELECT day, COUNT(*) AS sessions FROM workouts WHERE kind = 'strength' AND day BETWEEN ? AND ? AND EXISTS (SELECT 1 FROM workout_sets s WHERE s.workout_id = workouts.id) GROUP BY day ORDER BY day`)
      .all(from, to) as { day: string; sessions: number }[];
  }

  firstWorkoutDay(): string | null {
    return (this.db.prepare("SELECT MIN(day) AS d FROM workouts WHERE kind = 'strength'").get() as { d: string | null }).d;
  }

  // Settings and small bits of state ----------------------------------------

  breakPauseUntil(now: number): number | null {
    const until = this.get('state.breakPauseUntil');
    return typeof until === 'number' && until > now ? until : null;
  }

  get(key: string): unknown {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return undefined;
    }
  }

  set(key: string, value: unknown): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
      .run(key, JSON.stringify(value));
  }

  close(): void {
    this.db.close();
  }
}

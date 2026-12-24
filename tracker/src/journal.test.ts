import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApi, listen } from './api.ts';
import { DEFAULT_CONFIG } from './config.ts';
import { Journal } from './journal.ts';
import { Logger } from './logger.ts';
import { toastXml } from './notify.ts';
import { dayKey } from './planner.ts';
import { Store } from './store.ts';
import { cookieValue, createUi } from './ui.ts';

const TOKEN = 'b'.repeat(64);

describe('Journal', () => {
  let dir: string;
  let journal: Journal;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'raqib-journal-'));
    journal = new Journal(join(dir, 'data.db'));
  });
  afterEach(() => {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('shortens only the chosen block, keeps fixed times and can restore both days after restart', () => {
    const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
    const now = at(12, 9, 35);
    const study = journal.addPlanBlock({ day: '2026-11-12', start: at(12, 9), end: at(12, 10), label: 'Study', category: 'focus' });
    const gym = journal.addPlanBlock({ ...study, start: at(12, 10), end: at(12, 11), label: 'Gym', fixed: true });
    const adjust = (version?: string) => journal.adjustPlan(study.id, now, at(13, 9), now, version);
    assert.ok(journal.adjustPlan(gym.id, at(12, 10, 15), null, now).error);
    assert.ok(journal.adjustPlan(study.id, now, null, at(12, 10)).error);
    const preview = adjust();
    assert.equal(preview.extra?.end, at(13, 9, 35));
    assert.equal(journal.planBlock(study.id)?.start, at(12, 9));
    assert.ok(preview.version);
    assert.ok(!adjust(preview.version).error);
    assert.equal(journal.planBlock(study.id)?.start, now);
    assert.deepEqual(journal.planBlock(gym.id), gym);
    journal.close();
    journal = new Journal(join(dir, 'data.db'));
    const [change] = journal.planChanges(study.day);
    assert.deepEqual(change?.original, study);
    assert.ok(change && journal.undoPlanChange(change.id, now));
    assert.deepEqual(journal.planBlocks(study.day), [study, gym]);
    assert.deepEqual(journal.planBlocks('2026-11-13'), []);
  });

  it('rechecks both days before applying, and never undoes a later edit', () => {
    const now = new Date(2026, 10, 12, 9).getTime();
    const min = 60000;
    const b = journal.addPlanBlock({ day: '2026-11-12', start: now, end: now + 60 * min, label: 'Study', category: null });
    const adjust = (version?: string) => journal.adjustPlan(b.id, now + 30 * min, now + 1440 * min, now, version);
    const preview = adjust();
    const busy = journal.addPlanBlock({ ...b, day: '2026-11-13', start: now + 1450 * min, end: now + 1500 * min });
    assert.ok(adjust(preview.version).error);
    journal.deletePlanBlock(busy.id);
    journal.updatePlanBlock(b.id, { label: 'Read' });
    assert.ok(adjust(preview.version).error);
    assert.ok(!adjust(adjust().version).error);
    const change = journal.planChanges(b.day)[0]!;
    const other = journal.addPlanBlock({ ...b, label: 'Meeting', end: now + 10 * min });
    assert.equal(journal.undoPlanChange(change.id, now), false);
    journal.deletePlanBlock(other.id);
    journal.updatePlanBlock(change.moved!.id, { label: 'Edited' });
    assert.equal(journal.undoPlanChange(change.id, now), false);
    assert.equal(journal.planBlock(change.moved!.id)?.label, 'Edited');
    assert.equal(journal.planBlock(b.id)?.start, now + 30 * min);
  });

  it('keeps one focus timer across restarts, expiry and stale stop events', () => {
    const task = journal.addTask('2026-12-19', 'Read');
    const first = journal.startFocus(task.id, 25, 100);
    assert.ok(first);
    assert.equal(journal.startFocus(task.id, null, 200), null);
    journal.close();
    journal = new Journal(join(dir, 'data.db'));
    assert.deepEqual(journal.focusSession(300), first);
    assert.equal(journal.focusSession(100 + 25 * 60_000), null);
    assert.equal(journal.tasks(task.day)[0]?.doneAt, null);
    const second = journal.startFocus(task.id, null, 2_000_000);
    assert.ok(second);
    assert.equal(journal.stopFocus(first.id), false);
    assert.deepEqual(journal.focusSession(4_000_000), second);
    assert.equal(second.ends, null);
    assert.equal(journal.focusSession(second.expires), null);
    journal.updateTask(task.id, { done: true });
    journal.updateTask(task.id, { done: false });
    assert.equal(journal.focusSession(), null);
    journal.startFocus(task.id, null);
    journal.deleteTask(task.id);
    journal.addTask(task.day, 'New task');
    assert.equal(journal.focusSession(), null);
  });

  it('finds literal phrases in local check-ins, learning and project notes with inclusive date filters', () => {
    const day = '2026-11-10';
    const p = journal.addProject({ name: 'Trip' });
    journal.setLearning(day, 'CAFÉ 100%_ جديد');
    journal.setCheckin(day, 'evening', { note: 'café جديد' });
    journal.setProjectDay(p.id, day, { note: 'Café جديد' });
    journal.setCheckin('2026-11-09', 'morning', { note: 'Café' });
    const found = journal.searchNotes('café', day, day);
    assert.deepEqual(found.items.map((n) => n.kind), ['evening', 'learned', 'project']);
    assert.equal(found.items[2]?.projectId, p.id);
    assert.equal(journal.searchNotes('%_', day, day).items.length, 1);
    assert.equal(journal.searchNotes('جديد', day, day).items.length, 3);
    assert.equal(journal.searchNotes('café', '2026-11-09', day, 3).items[0]?.kind, 'morning');
    journal.setLearning(day, null);
    assert.equal(journal.searchNotes('%_', day, day).items.length, 0);
  });

  it('saves the same entry sent twice only once', () => {
    const first = journal.addEntry({ start: 0, end: 60_000, label: 'Rest', category: 'rest' });
    const again = journal.addEntry({ start: 0, end: 60_000, label: 'Rest', category: 'rest' });
    const other = journal.addEntry({ start: 0, end: 60_000, label: 'Prayer', category: 'prayer' });
    assert.equal(again.id, first.id);
    assert.notEqual(other.id, first.id);
    assert.equal(journal.entriesBetween(0, 60_000).length, 2);
  });

  it('only undoes a newly logged, unchanged gap, even if a row id is reused', () => {
    const data = { start: 0, end: 60_000, label: 'Rest', category: null };
    const { entry } = journal.logEntry(data, 100);
    assert.equal(journal.logEntry(data, 101).created, null);
    journal.updateEntry(entry.id, { ...data, label: 'Lunch' });
    assert.equal(journal.undoEntry(entry, 100), false);
    journal.deleteEntry(entry.id);
    const next = journal.logEntry(data, 102);
    assert.equal(journal.undoEntry(entry, 100), false);
    assert.equal(journal.undoEntry(next.entry, 102), true);
    assert.deepEqual(journal.entriesBetween(0, 60_000), []);
  });

  it('keeps tasks per day and carries unfinished ones over once', () => {
    const a = journal.addTask('2026-11-09', 'Call the bank');
    journal.addTask('2026-11-09', 'Gym');
    journal.updateTask(a.id, { done: true }, 500);
    assert.deepEqual(journal.carryOver('2026-11-09', '2026-11-10').map((t) => t.text), ['Gym']);
    assert.deepEqual(journal.carryOver('2026-11-09', '2026-11-10'), []);
    assert.equal(journal.tasks('2026-11-09')[0]?.doneAt, 500);
    assert.equal(journal.updateTask(a.id, { done: false })?.doneAt, null);
  });

  it('keeps a single chain and the original note when scheduling, deferring and splitting a next step', () => {
    const first = journal.addTask('2026-11-09', 'Read book', 1, 'Chapter 3');
    const other = journal.addTask(first.day, 'File invoices');
    assert.ok(journal.deferTask(other.id, first.day));
    const second = journal.scheduleTask(first.id, first.day, '2026-11-10')!;
    assert.equal(journal.scheduleTask(first.id, first.day, '2026-11-11'), null);
    assert.equal(journal.tasks(first.day)[0]?.forwarded, second.day);
    assert.deepEqual(journal.carryOver(first.day, second.day), []);
    assert.equal(journal.laterTasks()[0]?.id, other.id);
    const third = journal.carryOver(second.day, '2026-11-11')[0]!;
    assert.equal(third.moves, 2);
    const split = journal.scheduleTask(third.id, third.day, '2026-11-14', 'Read five pages')!;
    assert.deepEqual(split.original, { id: first.id, day: first.day });
    assert.equal(split.resumeNote, 'Chapter 3');
    assert.equal(journal.tasks(first.day)[0]?.text, 'Read book');
    journal.scheduleTask(other.id, first.day, second.day);
    assert.deepEqual(journal.laterTasks(), []);
    journal.deleteTask(first.id);
    assert.equal(journal.tasks(split.day)[0]?.original, undefined);
    assert.equal(journal.tasks(split.day)[0]?.text, 'Read five pages');
  });

  it('keeps a resume note after reopening, finishing and undoing a task', () => {
    const t = journal.addTask('2026-12-18', 'Write report', 10, 'Check the last table');
    journal.close();
    journal = new Journal(join(dir, 'data.db'));
    assert.deepEqual(journal.tasks(t.day), [t]);
    journal.updateTask(t.id, { done: true }, 50);
    assert.equal(journal.updateTask(t.id, { resumeNote: 'Proofread' })?.doneAt, 50);
    assert.equal(journal.updateTask(t.id, { done: true }, 70)?.doneAt, 50);
    assert.deepEqual(journal.carryOver(t.day, '2026-12-19'), []);
    const reopened = journal.updateTask(t.id, { done: false, text: 'Finish report' });
    assert.equal(reopened?.resumeNote, 'Proofread');
    const copied = journal.carryOver(t.day, '2026-12-19');
    assert.equal(copied[0]?.resumeNote, 'Proofread');
    journal.updateTask(t.id, { resumeNote: null });
    assert.equal(journal.tasks(t.day)[0]?.resumeNote, undefined);
    assert.deepEqual(journal.carryOver(t.day, '2026-12-19'), []);
    assert.deepEqual(journal.tasks('2026-12-19'), copied);
  });

  it('reminders start counting when created, edited, or switched back on', () => {
    const r = journal.addReminder('Water', { type: 'every', minutes: 60, from: '00:00', until: '24:00', days: [] }, true, 100);
    journal.markFired(r.id, 200);
    assert.equal(journal.updateReminder(r.id, { text: 'Drink water' }, 300)?.lastFiredAt, 200);
    journal.updateReminder(r.id, { enabled: false }, 400);
    assert.equal(journal.updateReminder(r.id, { enabled: true }, 500)?.lastFiredAt, 500);
    assert.equal(journal.reminders()[0]?.text, 'Drink water');
  });

  it('shares the database with the event store, and purge removes its rows too', () => {
    journal.addEntry({ start: 0, end: 10, label: 'Sleep', category: 'sleep' });
    journal.startAudio({ processName: 'Spotify.exe', exePath: null, title: null, domain: null }, 0, 10);
    journal.addTask('2020-01-01', 'Old');
    const store = new Store(join(dir, 'data.db'));
    store.purgeBefore(new Date(2021, 0, 1).getTime());
    store.close();
    assert.deepEqual(journal.entriesBetween(-1, 100), []);
    assert.deepEqual(journal.audioBetween(-1, 100), []);
    assert.deepEqual(journal.tasks('2020-01-01'), []);
  });

  it('keeps a day plan, saves a repeat once, and copies it to another day', () => {
    const at = (d: number, h: number) => new Date(2026, 10, d, h).getTime();
    const a = journal.addPlanBlock({ day: '2026-11-12', start: at(12, 9), end: at(12, 11), label: 'Study', category: 'study' });
    assert.equal(journal.addPlanBlock({ day: '2026-11-12', start: at(12, 9), end: at(12, 11), label: 'Study', category: 'study' }).id, a.id);
    journal.addPlanBlock({ day: '2026-11-12', start: at(12, 7), end: at(12, 8), label: 'Gym', category: 'exercise' });
    assert.deepEqual(journal.planBlocks('2026-11-12').map((b) => b.label), ['Gym', 'Study']);

    assert.equal(journal.updatePlanBlock(a.id, { end: at(12, 8) }), null, 'an end before the start is refused');
    assert.equal(journal.updatePlanBlock(a.id, { label: 'Study AWS', category: null })?.label, 'Study AWS');

    const day = 86_400_000;
    const copied = journal.copyPlan('2026-11-12', '2026-11-13', (ms) => ms + day);
    assert.equal(copied.length, 2);
    assert.equal(journal.copyPlan('2026-11-12', '2026-11-13', (ms) => ms + day).length, 0, 'copying again adds nothing');
    assert.deepEqual(journal.planBlocks('2026-11-13').map((b) => [b.label, b.start]), [['Gym', at(13, 7)], ['Study AWS', at(13, 9)]]);

    assert.equal(journal.deletePlanBlock(a.id), true);
    assert.equal(journal.planBlocks('2026-11-12').length, 1);

    const store = new Store(join(dir, 'data.db'));
    store.purgeBefore(new Date(2026, 10, 13).getTime());
    store.close();
    assert.deepEqual(journal.planBlocks('2026-11-12'), []);
    assert.equal(journal.planBlocks('2026-11-13').length, 2);
  });
});

describe('UI API', () => {
  let dir: string;
  let journal: Journal;
  let server: Server;
  let port: number;
  let tested: string[];

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'raqib-ui-'));
    const db = join(dir, 'data.db');
    new Store(db).close();
    journal = new Journal(db);
    tested = [];
    const logger = new Logger({ file: join(dir, 'ui.log') });
    const ui = createUi({
      journal,
      dbPath: db,
      config: DEFAULT_CONFIG,
      logger,
      token: TOKEN,
      testReminder: async (r) => void tested.push(r.text),
      testEvening: async () => void tested.push('evening'),
    });
    server = createApi(TOKEN, { onTab: () => {}, onEditor: () => {}, ui }, logger);
    port = await listen(server, 0);
  });
  afterEach(() => {
    server.close();
    server.closeAllConnections();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });

  function call(path: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: unknown } = {}) {
    return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text }));
      });
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }
  const signedIn = { cookie: `raqib=${cookieValue(TOKEN)}`, 'x-raqib': '1', 'content-type': 'application/json' };

  it('puts an uncategorised site into a category, and refuses a bad one', async () => {
    const file = join(dir, 'categories.json');
    writeFileSync(file, '{\n  "focus": ["work"],\n  "distraction": [],\n  "rules": [\n    { "category": "video", "domain": "youtube.com" }\n  ]\n}\n');
    const before = process.env['ACTIVITY_TRACKER_CATEGORIES'];
    process.env['ACTIVITY_TRACKER_CATEGORIES'] = file;
    try {
      const ok = await call('/v1/ui/categories', { method: 'POST', headers: signedIn, body: { category: 'work', kind: 'domain', value: 'hubspot.com' } });
      assert.equal(ok.status, 200);
      assert.match(readFileSync(file, 'utf8'), /"category": "work", "domain": \["hubspot.com"\], "note": "Added in رقيب"/);
      const bad = await call('/v1/ui/categories', { method: 'POST', headers: signedIn, body: { category: 'idle', kind: 'domain', value: 'x.com' } });
      assert.equal(bad.status, 400);
    } finally {
      if (before === undefined) delete process.env['ACTIVITY_TRACKER_CATEGORIES'];
      else process.env['ACTIVITY_TRACKER_CATEGORIES'] = before;
    }
  });

  it('swaps the key for a cookie, and refuses a wrong key', async () => {
    const ok = await call(`/ui/login?key=${TOKEN}&go=morning`);
    assert.equal(ok.status, 302);
    assert.equal(ok.headers['location'], '/ui/#morning');
    assert.match(String(ok.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
    assert.equal((await call('/ui/login?key=nope')).status, 401);
  });

  it('serves the pages to anyone, but the data only with the cookie and header', async () => {
    const page = await call('/ui/');
    assert.equal(page.status, 200);
    assert.match(String(page.headers['content-security-policy']), /frame-ancestors 'none'/);
    assert.equal((await call('/v1/ui/settings')).status, 401);
    assert.equal((await call('/v1/ui/settings', { headers: { cookie: signedIn.cookie } })).status, 403);
    assert.equal((await call('/v1/ui/settings', { headers: { ...signedIn, origin: 'https://evil.example' } })).status, 403);
    assert.equal((await call('/v1/ui/settings', { headers: signedIn })).status, 200);
  });

  const capture = (path: string, body: unknown) => call('/v1/ui/' + path, { method: 'POST', headers: signedIn, body });

  it('keeps a selected part of a gap private without changing any logged activity or PC totals', async () => {
    const start = new Date(2025, 10, 10, 9).getTime();
    const end = start + 30 * 60_000;
    const read = async () => JSON.parse((await call('/v1/ui/day?date=2025-11-10', { headers: signedIn })).body);
    const before = await read();
    const saved = await capture('private-times', { start, end, label: 'Must never be stored' });
    assert.equal(saved.status, 201);
    const { id } = JSON.parse(saved.body);
    const retry = await capture('private-times', { start, end });
    assert.equal(retry.status, 200);
    assert.deepEqual(JSON.parse(retry.body), { id, start, end });
    assert.equal((await capture('private-times', { start: start - 1000, end })).status, 409);
    const after = await read();
    assert.deepEqual(after.privateTimes, [{ id, start, end }]);
    assert.deepEqual(after.report, before.report);
    assert.equal(after.gapMs, before.gapMs - (end - start));
    assert.equal(after.gaps.length, 2);
    assert.equal(after.gaps[0].end, start);
    assert.equal(after.gaps[1].start, end);
    const reopen = () => call('/v1/ui/private-times/' + id, { method: 'DELETE', headers: signedIn });
    assert.equal((await reopen()).status, 204);
    assert.deepEqual((await read()).gaps, before.gaps);
    const again = await capture('private-times', { start, end });
    assert.notEqual(JSON.parse(again.body).id, id);
    assert.equal((await reopen()).status, 404);
    assert.equal((await read()).privateTimes.length, 1);
  });

  it('refuses stale, future and invalid private ranges, including active PC time', async () => {
    const start = new Date(2025, 10, 10, 9).getTime();
    const end = start + 60 * 60_000;
    const midnight = new Date(2025, 10, 11).getTime();
    for (const times of [{ start, end: start }, { start: start + 0.5, end }, { start, end: midnight + 1 },
      { start: Date.now() + 1000, end: Date.now() + 60000 }, { start }]) {
      assert.equal((await capture('private-times', times)).status, 400);
    }
    const store = new Store(join(dir, 'data.db'));
    try {
      store.apply([{ type: 'start', activity: { kind: 'window', processName: 'a.exe', exePath: 'a.exe', title: 'Read' }, start, end }]);
    } finally { store.close(); }
    assert.equal((await capture('private-times', { start, end })).status, 409);
    journal.addEntry({ start: end, end: end + 60_000, label: 'Lunch', category: 'meal' });
    assert.equal((await capture('private-times', { start: end, end: midnight })).status, 409);
    assert.equal(journal.privateTimesBetween(start, midnight).length, 0);
    assert.equal((await capture('private-times', { start: end + 60_000, end: midnight })).status, 201);
    assert.equal(journal.privateTimesBetween(midnight, midnight + 60_000).length, 0);
  });

  it('keeps private times across restarts and removes them with old history', () => {
    const file = join(dir, 'data.db');
    journal.markPrivate(1, 10);
    journal.markPrivate(10, 20);
    journal.close();
    journal = new Journal(file);
    assert.equal(journal.privateTimesBetween(0, 20).length, 2);
    const store = new Store(file);
    try { store.purgeBefore(15); } finally { store.close(); }
    assert.deepEqual(journal.privateTimesBetween(0, 20).map((p) => p.start), [10]);
  });

  it('keeps ideas and notes searchable separately from learning, including after review', async () => {
    const body = { text: '  Visit library  ', kind: 'idea', requestId: 'a' };
    const first = await capture('quick-notes', body);
    assert.equal(first.status, 201);
    const { id, day } = JSON.parse(first.body);
    journal.setLearning(day, 'Separate reflection');
    assert.equal(JSON.parse((await capture('quick-notes', body)).body).id, id);
    assert.equal((await capture('quick-notes', { ...body, text: 'Edit' })).status, 409);
    assert.equal((await capture('quick-notes', { kind: 'note', text: 'Library hours', requestId: 'b' })).status, 201);
    assert.equal(journal.learning(day)?.text, 'Separate reflection');
    const read = await call('/v1/ui/day?date=' + day, { headers: signedIn });
    assert.equal(JSON.parse(read.body).quickNotes.length, 2);
    const route = '/v1/ui/quick-notes/' + id;
    const review = (reviewed: unknown) => call(route, { method: 'PATCH', headers: signedIn, body: { reviewed } });
    assert.equal((await review('yes')).status, 400);
    assert.equal((await review(true)).status, 204);
    assert.deepEqual(journal.quickNotes('9999-12-31'), []);
    assert.deepEqual(journal.quickNotes('9999-12-31', true).map(n => n.kind), ['note']);
    const hits = JSON.parse((await capture('notes/search', { query: 'library' })).body).items;
    assert.equal(hits.length, 2);
    assert.equal(hits[0].quickId, id);
    assert.equal(hits[0].note, 'Visit library');
    assert.equal((await review(false)).status, 204);
    assert.equal(journal.quickNotes('9999-12-31', true).length, 2);
    assert.equal((await call(route, { method: 'DELETE', headers: signedIn })).status, 204);
    assert.equal((await review(false)).status, 404);
    assert.equal(journal.searchNotes('Visit', day, day).items.length, 0);
  });

  it('rejects invalid quick notes before writing anything', async () => {
    for (const change of [{ kind: 'task' }, { text: '   ' }, { text: 'a'.repeat(2001) }, { requestId: undefined }]) {
      assert.equal((await capture('quick-notes', { kind: 'idea', text: 'Test', requestId: 'a', ...change })).status, 400);
    }
    assert.equal(journal.quickNotes('9999-12-31', true).length, 0);
  });

  it('logs past activities once, allows adjacent times and protects existing entries', async () => {
    const log = (change = {}) => capture('entries/past', { start: 100, end: 900, label: 'Walk', category: 'rest', ...change });
    const first = await log();
    assert.equal(first.status, 201);
    const replay = await log();
    assert.equal(replay.status, 200);
    assert.equal(JSON.parse(replay.body).id, JSON.parse(first.body).id);
    assert.equal(JSON.parse(replay.body).created, null);
    assert.equal((await log({ start: 800, end: 1200 })).status, 409);
    assert.equal((await log({ label: 'Read' })).status, 409);
    assert.equal((await log({ start: 900, end: 1000 })).status, 201);
    const now = Date.now();
    for (const change of [{ start: now, end: now + 60000 }, { category: 'unknown' }, { start: 1.5 }, { start: 900 }]) {
      assert.equal((await log(change)).status, 400);
    }
    assert.equal(journal.entriesBetween(0, 2000).length, 2);
  });

  it('creates one linked task per planned day even when two windows submit, and counts only on completion', async () => {
    const day = '2099-11-10';
    const project = journal.addProject({ name: 'Read' });
    const s = journal.addSubtask(project.id, { title: 'Novel', total: 80, unit: 'pages' })!;
    journal.setTarget(s.id, day, 20);
    journal.addProgress(s.id, day, 6);
    const body = { day, text: 'Read chapter 3', resumeNote: 'Open at page 7', projectId: project.id,
      title: s.title, total: s.total, unit: s.unit, done: 6, doneToday: 6, target: 20 };
    const create = (change = {}) => capture('subtasks/' + s.id + '/task', { ...body, ...change });
    const results = await Promise.all([create(), create()]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
    const { task } = JSON.parse(results[0]!.body);
    assert.equal(task.target.subtaskId, s.id);
    assert.equal(task.resumeNote, body.resumeNote);
    assert.equal(task.doneAt, null);
    assert.equal(journal.subtask(s.id)?.done, 6);
    assert.equal(JSON.parse((await create({ text: 'Another name' })).body).task.text, body.text);
    assert.deepEqual(journal.tasks(day), [task]);
    const view = await call('/v1/ui/projects/' + project.id + '?date=' + day, { headers: signedIn });
    assert.deepEqual(JSON.parse(view.body).taskLinks, [{ id: task.id, day, doneAt: null, subtaskId: s.id }]);
    const next = '2099-11-11';
    journal.setTarget(s.id, next, 5);
    assert.equal((await create({ day: next, target: 5, doneToday: 0 })).status, 201);
    assert.equal(journal.tasks(next).length, 1);
    assert.equal((await capture('tasks/' + task.id + '/complete', { ...task.target, amount: 14 })).status, 200);
    assert.equal(journal.targetTasks(project.id, day).find((link) => link.id === task.id)?.doneAt, journal.task(task.id)!.doneAt);
    assert.equal(journal.subtask(s.id)?.done, 20);
    assert.equal((await create()).status, 200);
    assert.equal(journal.tasks(day).length, 1);
  });

  it('recognises an existing checkbox task and supports recreating it after deletion', async () => {
    const day = new Date().toLocaleDateString('en-CA');
    const project = journal.addProject({ name: 'Trip' });
    const s = journal.addSubtask(project.id, { title: 'Pack' })!;
    const original = journal.addLinkedTask(day, 'Pack suitcase', Date.now(), null, s.id)!;
    const create = () => capture('subtasks/' + s.id + '/task', { day, text: 'Pack', projectId: project.id,
      title: s.title, total: null, unit: null, done: 0, doneToday: 0, target: null });
    const existing = await create();
    assert.deepEqual(JSON.parse(existing.body), { created: false, task: original });
    journal.deleteTask(original.id);
    assert.equal((await create()).status, 201);
    assert.equal(journal.tasks(day)[0]?.text, 'Pack');
    assert.equal(journal.subtask(s.id)?.done, 0);
  });

  it('rejects stale, met, paused and invalid daily targets without creating tasks', async () => {
    const day = '2099-11-10';
    const project = journal.addProject({ name: 'Read' });
    const s = journal.addSubtask(project.id, { title: 'Novel', total: 80 })!;
    journal.setTarget(s.id, day, 10);
    const create = (change = {}) => capture('subtasks/' + s.id + '/task', { day, text: 'Read', projectId: project.id,
      title: s.title, total: s.total, unit: null, done: 0, doneToday: 0, target: 10, ...change });
    for (const invalid of [{ day: '2020-01-01' }, { day: 'later' }, { target: null }, { text: ' ' }, { resumeNote: 'a'.repeat(241) }]) {
      assert.equal((await create(invalid)).status, 400);
    }
    assert.equal((await create({ target: 4 })).status, 409);
    journal.updateProject(project.id, { status: 'paused' });
    assert.equal((await create()).status, 409);
    journal.updateProject(project.id, { status: 'active' });
    journal.addProgress(s.id, day, 10);
    assert.equal((await create()).status, 409);
    assert.equal((await create({ done: 10, doneToday: 10 })).status, 409);
    journal.deleteSubtask(s.id);
    assert.equal((await create()).status, 409);
    assert.deepEqual(journal.tasks(day), []);
  });

  it('adds confirmed task progress once, even with concurrent retries, a restart and manual corrections', async () => {
    const day = '2026-12-19';
    const project = journal.addProject({ name: 'Library' });
    const book = journal.addSubtask(project.id, { title: 'Read', total: 40, unit: 'pages' })!;
    journal.setTarget(book.id, day, 10);
    journal.addProgress(book.id, day, 3);
    journal.setProjectDay(project.id, day, { skipped: true });
    const response = await capture('tasks', { day, text: 'Chapter one', resumeNote: 'Page 4', subtaskId: book.id });
    assert.equal(response.status, 201);
    const { id, target } = JSON.parse(response.body);
    assert.equal(target.doneToday, 3);
    assert.equal(target.todayTarget, 10);
    assert.equal(target.amount, null);
    const complete = (amount: number) => capture('tasks/' + id + '/complete', { ...target, amount });
    const [a, b] = await Promise.all([complete(7), complete(7)]);
    assert.equal(a.status, 200);
    assert.deepEqual(JSON.parse(a.body), JSON.parse(b.body));
    assert.equal(JSON.parse(a.body).target.amount, 7);
    assert.equal(journal.subtask(book.id)?.done, 10);
    assert.equal(journal.projectDaysBetween(day, day)[0]?.skipped, false);
    assert.equal((await complete(8)).status, 409);
    journal.close();
    journal = new Journal(join(dir, 'data.db'));
    journal.setProgress(book.id, day, 6);
    assert.equal(journal.completeLinkedTask(id, target.linkId, 7, target)?.target?.amount, 7);
    assert.equal(journal.subtask(book.id)?.done, 6);
    journal.updateTask(id, { done: false });
    assert.equal(journal.completeLinkedTask(id, target.linkId, 7, target), null);
    assert.equal(journal.tasks(day)[0]?.doneAt, null);
    assert.equal(journal.updateTask(id, { done: true })?.target?.amount, 7);
    journal.deleteTask(id);
    assert.equal(journal.subtask(book.id)?.done, 6);
  });

  it('links, changes and removes targets and leaves the task intact when a target is deleted', async () => {
    const day = '2026-12-19';
    const project = journal.addProject({ name: 'Trip' });
    const a = journal.addSubtask(project.id, { title: 'Book' })!;
    const b = journal.addSubtask(project.id, { title: 'Pack' })!;
    const task = journal.addTask(day, 'Travel');
    const link = (linkId: number | null, subtaskId: number | null) => call('/v1/ui/tasks/' + task.id + '/target',
      { method: 'PUT', headers: signedIn, body: { linkId, subtaskId } });
    const original = JSON.parse((await link(null, a.id)).body).target;
    assert.equal(original.title, 'Book');
    const revised = JSON.parse((await link(original.linkId, b.id)).body).target;
    assert.equal(revised.title, 'Pack');
    assert.equal((await link(original.linkId, null)).status, 409);
    assert.equal((await capture('tasks/' + task.id + '/complete', { ...original, amount: 1 })).status, 409);
    assert.equal(journal.subtask(a.id)?.done, 0);
    assert.equal((await link(revised.linkId, null)).status, 200);
    assert.deepEqual(journal.tasks(day), [task]);
    await link(null, b.id);
    journal.deleteSubtask(b.id);
    assert.deepEqual(journal.tasks(day), [task]);
    journal.updateProject(project.id, { status: 'paused' });
    assert.equal((await link(null, a.id)).status, 409);
    assert.equal((await capture('tasks', { day, text: 'Duplicate', subtaskId: a.id })).status, 409);
    assert.deepEqual(journal.tasks(day), [task]);
    assert.deepEqual(JSON.parse((await call('/v1/ui/tasks/targets', { headers: signedIn })).body), []);
  });

  it('moves the target with a scheduled task and credits the checkbox on the new date only', async () => {
    const day = '2026-12-19';
    const project = journal.addProject({ name: 'Trip' });
    const item = journal.addSubtask(project.id, { title: 'Pack' })!;
    const task = journal.addLinkedTask(day, 'Pack suitcase', 1, 'Shoes', item.id)!;
    const moved = journal.scheduleTask(task.id, day, '2026-12-20')!;
    const carried = journal.carryOver(moved.day, '2026-12-21')[0]!;
    assert.equal(carried.target?.linkId, task.target?.linkId);
    assert.equal(journal.tasks(day)[0]?.target, undefined);
    assert.equal(journal.linkTask(task.id, null, item.id), null);
    const finish = (id: number, amount: number) => capture('tasks/' + id + '/complete', { ...task.target, amount });
    assert.equal((await finish(task.id, 1)).status, 409);
    assert.equal((await finish(carried.id, 2)).status, 409);
    assert.equal((await finish(carried.id, 1)).status, 200);
    assert.equal((await finish(carried.id, 1)).status, 200);
    assert.deepEqual(journal.progressBetween(day, carried.day).map((p) => [p.day, p.amount]), [[carried.day, 1]]);
    assert.equal(journal.tasks(carried.day)[0]?.resumeNote, 'Shoes');
  });

  it('rejects stale values and invalid amounts without ticking the task, and supports task-only completion', async () => {
    const day = '2026-12-19';
    const project = journal.addProject({ name: 'Read' });
    const item = journal.addSubtask(project.id, { title: 'Novel', total: 12 })!;
    const task = journal.addLinkedTask(day, 'Read one chapter', 1, null, item.id)!;
    const finish = (amount: unknown) => capture('tasks/' + task.id + '/complete', { ...task.target, amount });
    for (const bad of [-1, 0.5, '1', null, 1000001]) assert.equal((await finish(bad)).status, 400);
    assert.equal((await finish(13)).status, 409);
    journal.addProgress(item.id, day, 5);
    assert.equal((await finish(2)).status, 409);
    assert.equal(journal.tasks(day)[0]?.doneAt, null);
    assert.equal((await finish(0)).status, 200);
    assert.equal((await finish(2)).status, 409);
    assert.equal(journal.subtask(item.id)?.done, 5);
    assert.equal(journal.tasks(day)[0]?.target?.amount, 0);
    assert.ok(journal.tasks(day)[0]?.doneAt);
  });

  it('captures tasks with optional first steps and validates edits before saving', async () => {
    const day = '2026-12-19';
    const add = (resumeNote: unknown) => call('/v1/ui/tasks', {
      method: 'POST', headers: signedIn, body: { day, text: 'Read', resumeNote },
    });
    assert.equal((await add('x'.repeat(241))).status, 400);
    assert.equal((await add(false)).status, 400);
    assert.deepEqual(journal.tasks(day), []);
    const saved = await add('   Page 42   ');
    assert.equal(saved.status, 201);
    const task = JSON.parse(saved.body);
    assert.equal(task.resumeNote, 'Page 42');
    const patch = (resumeNote: unknown) => call('/v1/ui/tasks/' + task.id, {
      method: 'PATCH', headers: signedIn, body: { resumeNote },
    });
    assert.equal((await patch('x'.repeat(241))).status, 400);
    assert.deepEqual(journal.tasks(day), [task]);
    assert.equal((await patch('Chapter 7')).status, 200);
    assert.equal(journal.tasks(day)[0]?.resumeNote, 'Chapter 7');
    assert.equal((await patch('  ')).status, 200);
    assert.equal(journal.tasks(day)[0]?.resumeNote, undefined);
    assert.equal(journal.tasks(day)[0]?.text, 'Read');
  });

  const lunch = { start: 123, end: 1800000, label: 'Lunch', category: 'meal' };
  const walk = { start: lunch.end, end: 2700456, label: 'Walk', category: null };
  const split = (parts: unknown) => call('/v1/ui/entries/split', { method: 'POST', headers: signedIn, body: { parts } });
  const undoSplit = (body: unknown) => call('/v1/ui/entries/split/undo', { method: 'POST', headers: signedIn, body });

  it('logs both sides of a gap once with exact edges, and only the original receipt can undo them', async () => {
    const saved = await split([lunch, walk]);
    assert.equal(saved.status, 201);
    const receipt = JSON.parse(saved.body);
    const retry = await split([lunch, walk]);
    assert.equal(retry.status, 200);
    assert.deepEqual(JSON.parse(retry.body), { parts: receipt.parts, created: null });
    assert.equal((await undoSplit(JSON.parse(retry.body))).status, 400);
    assert.deepEqual(journal.entriesBetween(0, walk.end), [{ ...lunch, id: receipt.parts[0].id }, { ...walk, id: receipt.parts[1].id }]);
    assert.equal((await undoSplit(receipt)).status, 204);
    assert.deepEqual(journal.entriesBetween(0, walk.end), []);
    assert.equal((await undoSplit(receipt)).status, 409);
  });

  it('refuses incomplete, discontinuous or overlapping split entries without saving half a gap', async () => {
    for (const parts of [null, [lunch], [lunch, null], [lunch, { ...walk, label: ' ' }], [lunch, { ...walk, start: lunch.end + 1 }],
      [lunch, { ...walk, start: lunch.end - 1 }], [lunch, { ...walk, end: walk.start }]]) {
      assert.equal((await split(parts)).status, 400);
    }
    assert.deepEqual(journal.entriesBetween(0, walk.end), []);
    const existing = journal.addEntry({ ...walk, start: walk.start + 10 });
    assert.equal((await split([lunch, walk])).status, 409);
    assert.deepEqual(journal.entriesBetween(0, walk.end), [existing]);
  });

  it('leaves both entries intact when one changes before split Undo', async () => {
    const receipt = JSON.parse((await split([lunch, walk])).body);
    const edited = { ...receipt.parts[1], label: 'Walk home' };
    journal.updateEntry(edited.id, edited);
    assert.equal((await undoSplit(receipt)).status, 409);
    assert.deepEqual(journal.entriesBetween(0, walk.end), [receipt.parts[0], edited]);
  });

  it('logs entries, keeps tasks, and validates what it gets', async () => {
    const entry = await call('/v1/ui/entries', { method: 'POST', headers: signedIn, body: { start: 0, end: 60_000, label: 'Gym', category: 'exercise' } });
    assert.equal(entry.status, 201);
    const receipt = JSON.parse(entry.body);
    const undo = () => call(`/v1/ui/entries/${receipt.id}/undo`, { method: 'POST', headers: signedIn, body: receipt });
    assert.equal((await undo()).status, 204);
    assert.equal((await undo()).status, 409);
    assert.equal((await call('/v1/ui/entries', { method: 'POST', headers: signedIn, body: { start: 10, end: 5, label: 'x' } })).status, 400);
    assert.equal((await call('/v1/ui/tasks', { method: 'POST', headers: signedIn, body: { day: '2026-11-10', text: 'Read' } })).status, 201);
    assert.equal((await call('/v1/ui/tasks', { method: 'POST', headers: signedIn, body: { day: 'soon', text: 'Read' } })).status, 400);
    assert.equal(journal.tasks('2026-11-10')[0]?.text, 'Read');
  });

  it('adds, tests, and deletes reminders', async () => {
    const made = await call('/v1/ui/reminders', { method: 'POST', headers: signedIn, body: { text: 'Pills', schedule: { type: 'at', times: ['09:00'] } } });
    assert.equal(made.status, 201);
    const { id } = JSON.parse(made.body) as { id: number };
    assert.equal((await call(`/v1/ui/reminders/${id}/test`, { method: 'POST', headers: signedIn })).status, 204);
    assert.deepEqual(tested, ['Pills']);
    assert.equal((await call('/v1/ui/reminders', { method: 'POST', headers: signedIn, body: { text: 'Bad', schedule: { type: 'every', minutes: -1 } } })).status, 400);
    assert.equal((await call(`/v1/ui/reminders/${id}`, { method: 'DELETE', headers: signedIn })).status, 204);
    assert.deepEqual(journal.reminders(), []);
  });

  it('saves check-ins, goals, and weekly reviews, and validates them', async () => {
    const put = (body: unknown) => call('/v1/ui/checkins', { method: 'PUT', headers: signedIn, body });
    assert.equal((await put({ day: '2026-11-10', part: 'morning', mood: 4, energy: 2 })).status, 200);
    assert.equal((await put({ day: '2026-11-10', part: 'morning', note: 'Slept badly' })).status, 200);
    assert.deepEqual(
      journal.checkins('2026-11-10').map(({ mood, energy, note }) => ({ mood, energy, note })),
      [{ mood: 4, energy: 2, note: 'Slept badly' }],
    );
    assert.equal((await put({ day: '2026-11-10', part: 'morning', mood: 6 })).status, 400);
    assert.equal((await put({ day: '2026-11-10', part: 'noon', mood: 3 })).status, 400);

    const made = await call('/v1/ui/goals', { method: 'POST', headers: signedIn, body: { day: '2026-11-10', text: 'Finish the court papers' } });
    assert.equal(made.status, 201);
    const { id } = JSON.parse(made.body) as { id: number };
    assert.equal((await call(`/v1/ui/goals/${id}`, { method: 'PATCH', headers: signedIn, body: { result: 'partly' } })).status, 200);
    assert.equal(journal.goals('2026-11-10')[0]?.result, 'partly');
    assert.equal((await call(`/v1/ui/goals/${id}`, { method: 'PATCH', headers: signedIn, body: { result: 'maybe' } })).status, 400);

    assert.equal((await call('/v1/ui/reviews/2026-11-09', { method: 'PUT', headers: signedIn, body: { wentWell: 'Gym twice' } })).status, 200);
    assert.equal(journal.review('2026-11-09')?.wentWell, 'Gym twice');
    assert.equal((await call('/v1/ui/reviews/2026-11-10', { method: 'PUT', headers: signedIn, body: { wentWell: 'x' } })).status, 400);
  });

  it('saves what you learned on a day, and clears it when emptied', async () => {
    assert.equal((await call('/v1/ui/learned', { method: 'PUT', headers: signedIn, body: { day: '2026-11-10', text: '- How WAL mode works' } })).status, 200);
    assert.equal(journal.learning('2026-11-10')?.text, '- How WAL mode works');
    journal.setLearning('2026-11-12', 'Deadlift bracing');
    assert.deepEqual(journal.learningsBetween('2026-11-09', '2026-11-15').map((l) => l.day), ['2026-11-10', '2026-11-12']);
    assert.equal((await call('/v1/ui/learned', { method: 'PUT', headers: signedIn, body: { day: '2026-11-10', text: '' } })).status, 200);
    assert.equal(journal.learning('2026-11-10'), null);
    assert.equal((await call('/v1/ui/learned', { method: 'PUT', headers: signedIn, body: { day: 'yesterday', text: 'x' } })).status, 400);
  });

  it('builds a week, with the week before to compare', async () => {
    journal.setCheckin('2026-11-10', 'evening', { mood: 2 });
    journal.addEntry({ start: new Date(2026, 10, 9, 23).getTime(), end: new Date(2026, 10, 10, 7).getTime(), label: 'Sleep', category: 'sleep' });
    const res = await call('/v1/ui/week?date=2026-11-11', { headers: signedIn });
    assert.equal(res.status, 200);
    const week = JSON.parse(res.body) as { start: string; end: string; days: { date: string; mood: number | null; sleep: { totalMs: number } }[]; previous: unknown };
    assert.equal(week.start, '2026-11-09');
    assert.equal(week.end, '2026-11-15');
    assert.equal(week.days.length, 7);
    assert.equal(week.days[1]?.mood, 2);
    assert.equal(week.days[1]?.sleep.totalMs, 8 * 3600_000);
    assert.ok(week.previous);
  });

  it('links a goal to a same-day task without duplicating it or auto-rating the goal', async () => {
    const day = '2026-12-21';
    const goal = journal.addGoal(day, 'Read');
    const other = journal.addTask('2026-12-20', 'Other');
    const link = (taskId: unknown, previous: number | null = null) => call('/v1/ui/goals/' + goal.id + '/task',
      { method: 'PUT', headers: signedIn, body: { day, previous, taskId } });
    assert.equal((await link('bad')).status, 400);
    assert.equal((await link(other.id)).status, 409);
    assert.equal((await link('new')).status, 204);
    assert.equal((await link('new')).status, 409);
    assert.equal(journal.tasks(day).length, 1);
    const task = journal.tasks(day)[0]!;
    journal.updateTask(task.id, { done: true });
    assert.deepEqual(journal.goals(day), [{ ...goal, taskId: task.id }]);
    assert.equal((await link(null, task.id)).status, 204);
    assert.equal((await link(task.id)).status, 204);
    journal.deleteTask(task.id);
    assert.deepEqual(journal.goals(day), [goal]);
    assert.equal(journal.lastCheckinBefore(day), null);
    journal.setCheckin(other.day, 'morning', { mood: 4 });
    assert.equal(journal.lastCheckinBefore(day), other.day);
  });

  it('carries a task from today only once and keeps its note, protecting an active timer', async () => {
    const from = dayKey(Date.now());
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const to = dayKey(d.getTime());
    const task = journal.addTask(from, 'Prepare session', Date.now(), 'Review opening');
    const schedule = (date: string) => call('/v1/ui/tasks/' + task.id + '/schedule',
      { method: 'POST', headers: signedIn, body: { from, to: date } });
    assert.equal((await schedule(from)).status, 400);
    const current = journal.startFocus(task.id, 25)!;
    assert.equal((await schedule(to)).status, 409);
    journal.stopFocus(current.id);
    assert.equal((await schedule(to)).status, 201);
    assert.equal((await schedule(to)).status, 409);
    assert.equal(journal.startFocus(task.id, 25), null);
    assert.equal(journal.tasks(to)[0]?.resumeNote, task.resumeNote);
    assert.equal(journal.tasks(to)[0]?.original?.id, task.id);
    assert.equal(journal.task(task.id)?.forwarded, to);
  });

  it('pauses only return prompts for one hour and can resume early', async () => {
    const change = (method: string) => call('/v1/ui/break-pause', { method, headers: signedIn });
    const at = Date.now();
    const { until } = JSON.parse((await change('POST')).body);
    assert.ok(until >= at + 3600000 && until <= Date.now() + 3600000);
    assert.equal(journal.breakPauseUntil(until - 1), until);
    assert.equal(journal.breakPauseUntil(until), null);
    assert.equal((await change('DELETE')).status, 200);
    assert.equal(journal.breakPauseUntil(at), null);
  });

  it('validates focus requests and stops only the chosen session', async () => {
    const task = journal.addTask('2026-12-19', 'Read');
    const start = (minutes: unknown) => call('/v1/ui/focus', { method: 'POST', headers: signedIn, body: { taskId: task.id, minutes } });
    assert.equal((await start(-1)).status, 400);
    assert.equal((await start(241)).status, 400);
    const result = await start(null);
    assert.equal(result.status, 201);
    assert.equal((await start(30)).status, 409);
    const id = JSON.parse(result.body).id;
    assert.equal((await call('/v1/ui/focus/' + id, { method: 'DELETE', headers: signedIn })).status, 204);
    assert.equal(journal.focusSession(), null);
    assert.equal(journal.tasks(task.day)[0]?.doneAt, null);
  });

  it('saves a named snapshot and rechecks overnight and newly added conflicts before applying', async () => {
    const at = (d: number, h: number) => new Date(2026, 10, d, h).getTime();
    const source = '2026-11-12';
    const dest = '2026-11-15';
    const save = (name: string) => call('/v1/ui/templates', { method: 'POST', headers: signedIn, body: { day: source, name } });
    assert.equal((await save('Workday')).status, 409);
    const block = (day: string, label: string, start: number, end: number) => journal.addPlanBlock({ day, start, end, label, category: 'focus' });
    block(source, 'Breakfast', at(12, 6), at(12, 7));
    block(source, 'Study', at(12, 9), at(12, 11));
    const shift = block(source, 'Night shift', at(12, 23), at(13, 2));
    const result = await save('Workday');
    assert.equal(result.status, 201);
    assert.equal((await save('workday')).status, 409);
    const path = '/v1/ui/templates/' + JSON.parse(result.body).id + '?day=' + dest;
    journal.deletePlanBlock(shift.id);
    block('2026-11-14', 'Travel', at(14, 22), at(15, 7));
    const preview = JSON.parse((await call(path, { headers: signedIn })).body);
    assert.equal(preview.blocks[0].reason, 'Overlaps Travel');
    assert.equal(preview.blocks[1].reason, null);
    assert.equal(preview.blocks[2].end, at(16, 2));
    assert.deepEqual(journal.planBlocks(dest), []);
    block(dest, 'Meeting', at(15, 10), at(15, 11));
    const apply = async () => JSON.parse((await call(path, { method: 'POST', headers: signedIn, body: { selected: [0, 1, 2] } })).body);
    assert.equal((await apply()).added.length, 1);
    assert.equal((await apply()).added.length, 0);
    assert.equal((await call(path, { method: 'DELETE', headers: signedIn })).status, 204);
    assert.equal((await call(path, { headers: signedIn })).status, 404);
    assert.deepEqual(journal.planBlocks(dest).map((b) => b.label), ['Meeting', 'Night shift']);
    assert.deepEqual(journal.dayTemplates(), []);
  });

  it('plans a day, checks the blocks, copies a plan, and shows it with the day', async () => {
    const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
    const post = (body: unknown) => call('/v1/ui/plan', { method: 'POST', headers: signedIn, body });
    const made = await post({ day: '2026-11-12', start: at(12, 9), end: at(12, 11), label: 'Study', category: 'study' });
    assert.equal(made.status, 201);
    const { id } = JSON.parse(made.body) as { id: number };
    // Runs past midnight: fine. Starts on another day, ends before it starts, or no label: refused.
    assert.equal((await post({ day: '2026-11-12', start: at(12, 23), end: at(13, 0, 30), label: 'Read' })).status, 201);
    assert.equal((await post({ day: '2026-11-12', start: at(13, 9), end: at(13, 10), label: 'x' })).status, 400);
    assert.equal((await post({ day: '2026-11-12', start: at(12, 10), end: at(12, 9), label: 'x' })).status, 400);
    assert.equal((await post({ day: '2026-11-12', start: at(12, 10), end: at(12, 11), label: ' ' })).status, 400);

    const moved = await call(`/v1/ui/plan/${id}`, { method: 'PUT', headers: signedIn, body: { start: at(12, 8), end: at(12, 10), label: 'Study AWS', category: 'study' } });
    assert.equal(moved.status, 200);
    assert.equal(journal.planBlock(id)?.start, at(12, 8));
    assert.equal((await call('/v1/ui/plan/999', { method: 'PUT', headers: signedIn, body: { label: 'x' } })).status, 404);

    const copy = await call('/v1/ui/plan/copy', { method: 'POST', headers: signedIn, body: { from: '2026-11-12', to: '2026-11-13' } });
    assert.equal(copy.status, 200);
    const next = JSON.parse((await call('/v1/ui/plan?date=2026-11-13', { headers: signedIn })).body) as { blocks: { start: number; end: number; label: string }[] };
    assert.deepEqual(next.blocks.map((b) => [b.label, b.start, b.end]), [['Study AWS', at(13, 8), at(13, 10)], ['Read', at(13, 23), at(14, 0, 30)]]);

    const day = JSON.parse((await call('/v1/ui/day?date=2026-11-12', { headers: signedIn })).body) as { plan: unknown[]; planComparison: { blocks: { status: string }[] } };
    assert.equal(day.plan.length, 2);
    assert.equal(day.planComparison.blocks[0]?.status, 'missed', 'nothing was recorded, so the past block was missed');

    assert.equal((await call(`/v1/ui/plan/${id}`, { method: 'DELETE', headers: signedIn })).status, 204);
    assert.equal(journal.planBlocks('2026-11-12').length, 1);
  });

  it('builds a day, with the whole day as one gap when nothing was recorded', async () => {
    const day = await call('/v1/ui/day?date=2026-11-01', { headers: signedIn });
    assert.equal(day.status, 200);
    const view = JSON.parse(day.body) as { gaps: { ms: number }[]; activeMs: number };
    assert.equal(view.activeMs, 0);
    assert.equal(view.gaps.length, 1);
    assert.equal(view.gaps[0]?.ms, new Date(2026, 10, 2).getTime() - new Date(2026, 10, 1).getTime());
  });
});

describe('toastXml', () => {
  it('escapes text and offers snooze and done for reminders', () => {
    const xml = toastXml({ title: 'Meds <now> & "then"', lines: ['رقيب'], reminder: true, actions: [{ kind: 'snooze' }, { kind: 'dismiss', label: 'Done' }] });
    assert.match(xml, /scenario="reminder"/);
    assert.match(xml, /Meds &lt;now&gt; &amp; &quot;then&quot;/);
    assert.match(xml, /arguments="snooze" hint-inputId="snoozeTime"/);
    assert.match(xml, /arguments="dismiss" content="Done"/);
  });

  it('opens a page when clicked', () => {
    const xml = toastXml({ title: 'Day', lines: [], url: 'http://127.0.0.1:1/ui/login?key=a&go=evening' });
    assert.match(xml, /activationType="protocol" launch="http:\/\/127\.0\.0\.1:1\/ui\/login\?key=a&amp;go=evening"/);
  });
});

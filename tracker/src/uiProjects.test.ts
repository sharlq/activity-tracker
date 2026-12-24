import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import type { Server } from 'node:http';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { createApi, listen } from './api.ts';
import { DEFAULT_CONFIG } from './config.ts';
import { Journal } from './journal.ts';
import { Logger } from './logger.ts';
import type { ProjectOverview } from './projects.ts';
import { Store } from './store.ts';
import { cookieValue, createUi } from './ui.ts';

const TOKEN = 'c'.repeat(64);
const TODAY = '2026-11-10';
const NOW = new Date(2026, 10, 10, 20, 0).getTime();

describe('project routes in the window', () => {
  let dir: string;
  let journal: Journal;
  let server: Server;
  let port: number;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'raqib-ui-projects-'));
    const db = join(dir, 'data.db');
    new Store(db).close();
    journal = new Journal(db);
    const logger = new Logger({ file: join(dir, 'ui.log') });
    const ui = createUi({ journal, dbPath: db, config: DEFAULT_CONFIG, logger, token: TOKEN, now: () => NOW, testReminder: async () => {}, testEvening: async () => {} });
    server = createApi(TOKEN, { onTab: () => {}, onEditor: () => {}, ui }, logger);
    port = await listen(server, 0);
  });
  afterEach(() => {
    server.close();
    server.closeAllConnections();
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const headers = { cookie: `raqib=${cookieValue(TOKEN)}`, 'x-raqib': '1', 'content-type': 'application/json' };
  function call<T = ProjectOverview>(path: string, method = 'GET', body?: unknown, signedIn = true) {
    return new Promise<{ status: number; json: T }>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: `/v1/ui${path}`, method, headers: { host: `127.0.0.1:${port}`, ...(signedIn ? headers : {}) } }, (res) => {
        let text = '';
        res.on('data', (c) => (text += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, json: (text ? JSON.parse(text) : null) as T }));
      });
      req.on('error', reject);
      req.end(body === undefined ? undefined : JSON.stringify(body));
    });
  }

  it('needs the window to be signed in', async () => {
    assert.equal((await call('/projects', 'GET', undefined, false)).status, 401);
  });

  it('schedules one trial per week, rejects future and unplanned answers, and allows corrections', async () => {
    const trial = { week: '2026-11-09', title: 'Read first', metric: 'focusMs', dates: [TODAY, '2026-11-11'] };
    const created = await call<{ id: number }>('/experiments', 'POST', trial);
    assert.equal(created.status, 201);
    assert.equal((await call('/experiments', 'POST', trial)).status, 409);
    assert.equal((await call('/experiments', 'POST', { ...trial, metric: 'unknown' })).status, 400);
    assert.equal((await call('/experiments', 'POST', { ...trial, dates: ['2026-11-09'] })).status, 400);
    const path = '/experiments/' + created.json.id;
    const answer = (date: string, answer: string | null) => call(path, 'PATCH', { date, answer });
    assert.equal((await answer('2026-11-11', 'tried')).status, 400);
    assert.equal((await answer('2026-11-09', 'tried')).status, 409);
    for (const value of ['tried', 'skipped', null]) {
      assert.equal((await answer(TODAY, value)).status, 200);
      assert.equal(journal.experiment(trial.week)?.dates[TODAY], value);
    }
    assert.equal((await call(path, 'DELETE')).status, 204);
    assert.equal(journal.experiment(trial.week), null);
  });

  it('creates a project, adds sub-tasks, and records the day', async () => {
    const made = await call('/projects', 'POST', { name: 'Anatomy exam', due: '2026-11-28', color: '#2f6bd8' });
    assert.equal(made.status, 201);
    const id = made.json.id;
    assert.equal((await call(`/projects/${id}/subtasks`, 'POST', { title: 'Slides', total: 120, unit: 'slides' })).status, 201);
    const withSheet = await call(`/projects/${id}/subtasks`, 'POST', { title: 'Summary sheet' });
    const [slides, sheet] = withSheet.json.subtasks;
    assert.ok(slides && sheet);

    assert.equal((await call(`/subtasks/${slides.id}/progress`, 'PUT', { day: TODAY, amount: 15 })).json.subtasks[0]?.doneToday, 15);
    // Setting the day again replaces, not adds.
    assert.equal((await call(`/subtasks/${slides.id}/progress`, 'PUT', { day: TODAY, amount: 12 })).json.subtasks[0]?.done, 12);
    assert.equal((await call(`/subtasks/${sheet.id}`, 'PATCH', { done: true, day: TODAY })).json.subtasks[1]?.done, 1);
    const noted = await call(`/projects/${id}/days/${TODAY}`, 'PUT', { note: 'Chapters 1 and 2' });
    assert.equal(noted.json.today?.note, 'Chapters 1 and 2');
    assert.equal(noted.json.lastWorked, TODAY);
    for (const skipped of [true, false]) {
      const toggled = await call(`/projects/${id}/days/${TODAY}`, 'PUT', { skipped });
      assert.equal(toggled.json.today?.skipped, skipped);
      assert.equal(toggled.json.today?.note, 'Chapters 1 and 2');
    }

    const list = await call<{ today: string; projects: ProjectOverview[] }>('/projects');
    assert.equal(list.json.today, TODAY);
    assert.equal(list.json.projects[0]?.fraction, (12 / 120 + 1) / 2);

    const history = await call<{ day: string; progress: { amount: number }[]; note: string | null }[]>(`/projects/${id}/history`);
    assert.deepEqual(history.json.map((d) => [d.day, d.progress.length, d.note]), [[TODAY, 2, 'Chapters 1 and 2']]);
  });

  it('previews selected days, protects progress and detects intervening edits before replacing targets', async () => {
    const { json: p } = await call('/projects', 'POST', { name: 'Book' });
    const { json: view } = await call(`/projects/${p.id}/subtasks`, 'POST', { title: 'Read', total: 74, unit: 'pages' });
    const id = view.subtasks[0]!.id;
    const path = `/subtasks/${id}/pace`;
    journal.setProgress(id, TODAY, 4);
    journal.setTarget(id, '2026-11-09', 7);
    journal.setTarget(id, '2026-11-11', 9);
    journal.setTarget(id, '2026-11-20', 10);
    const choice = { through: '2026-11-14', days: ['2026-11-14', TODAY, '2026-11-12', '2026-11-13'] };
    const preview = () => call<{ version: string; targets: { amount: number }[] }>(path, 'POST', choice);
    const apply = (version: string) => call(path, 'PUT', { ...choice, version });
    const first = (await preview()).json;
    assert.deepEqual(first.targets.map((t) => t.amount), [19, 15, 15, 15]);
    assert.equal(journal.targets(id).length, 3);
    journal.setProgress(id, TODAY, 5);
    assert.equal((await apply(first.version)).status, 409);
    const second = (await preview()).json;
    assert.deepEqual(second.targets.map((t) => t.amount), [20, 15, 15, 14]);
    journal.setTarget(id, '2026-11-11', 3);
    assert.equal((await apply(second.version)).status, 409);
    assert.equal((await apply((await preview()).json.version)).status, 200);
    assert.deepEqual(journal.targets(id).map((t) => [t.day, t.amount]), [
      ['2026-11-09', 7], [TODAY, 20], ['2026-11-12', 15], ['2026-11-13', 15], ['2026-11-14', 14], ['2026-11-20', 10],
    ]);
    assert.equal(journal.subtask(id)?.done, 5);
    for (const days of [[], [TODAY, TODAY], ['2026-11-09'], ['2026-11-15']]) {
      assert.equal((await call(path, 'POST', { ...choice, days })).status, 400);
    }
  });

  it('checks time before saving a partial pace plan and preserves completed and reserved units', async () => {
    const project = journal.addProject({ name: 'Book', due: '2026-11-11' });
    const s = journal.addSubtask(project.id, { title: 'Read', total: 20, unit: 'pages' })!;
    journal.setProgress(s.id, TODAY, 4);
    journal.setTarget(s.id, '2026-11-20', 2);
    const path = '/subtasks/' + s.id + '/pace';
    const budget = { from: '09:00', until: '20:30', dailyMinutes: 40, minutesPerUnit: 10 };
    const body = { through: '2026-11-12', days: [TODAY, '2026-11-11', '2026-11-12'], budget };
    const preview = () => call<{ version: string; targets: { amount: number }[]; unscheduled: number; afterDeadline: number; reservedLate: number }>(path, 'POST', body);
    const first = (await preview()).json;
    assert.deepEqual(first.targets.map((t) => t.amount), [7, 4, 4]);
    assert.equal(first.unscheduled, 3);
    assert.equal(first.afterDeadline, 4);
    assert.equal(first.reservedLate, 2);
    journal.addPlanBlock({ day: TODAY, label: 'Dinner', category: null, start: NOW, end: NOW + 30 * 60000 });
    const apply = (version: string) => call(path, 'PUT', { ...body, version });
    assert.equal((await apply(first.version)).status, 409);
    assert.equal(journal.targets(s.id).length, 1);
    const fresh = (await preview()).json;
    assert.equal((await apply(fresh.version)).status, 200);
    assert.deepEqual(journal.targets(s.id).map((t) => t.amount), [4, 4, 4, 2]);
    assert.equal(journal.subtask(s.id)?.done, 4);
    const full = { ...body, days: [TODAY] };
    const empty = await call<{ version: string }>(path, 'POST', full);
    assert.equal((await call(path, 'PUT', { ...full, version: empty.json.version })).status, 409);
    assert.equal(journal.targets(s.id).length, 4);
    for (const change of [{ from: '25:00' }, { until: '08:59' }, { dailyMinutes: 0 }, { minutesPerUnit: 0 }, { minutesPerUnit: 0.05 }]) {
      assert.equal((await call(path, 'POST', { ...body, budget: { ...budget, ...change } })).status, 400);
    }
  });

  it('edits the plan one day at a time', async () => {
    const { json: p } = await call('/projects', 'POST', { name: 'Book' });
    const { json: withSub } = await call(`/projects/${p.id}/subtasks`, 'POST', { title: 'Pages', total: 300, unit: 'pages' });
    const sub = withSub.subtasks[0];
    assert.ok(sub);
    await call(`/subtasks/${sub.id}/targets/${TODAY}`, 'PUT', { amount: 20 });
    const planned = await call(`/subtasks/${sub.id}/targets/2026-11-11`, 'PUT', { amount: 20 });
    assert.equal(planned.json.subtasks[0]?.todayTarget, 20);
    assert.equal(planned.json.subtasks[0]?.plan?.days.length, 2);
    const removed = await call(`/subtasks/${sub.id}/targets/2026-11-11`, 'PUT', { amount: 0 });
    assert.equal(removed.json.subtasks[0]?.plan?.days.length, 1);
  });

  it('changes status, refuses bad input, and deletes', async () => {
    const { json: p } = await call('/projects', 'POST', { name: 'Trip' });
    assert.equal((await call(`/projects/${p.id}`, 'PATCH', { status: 'paused' })).json.status, 'paused');
    assert.equal((await call(`/projects/${p.id}`, 'PATCH', { status: 'gone' })).status, 400);
    assert.equal((await call('/projects', 'POST', { name: '' })).status, 400);
    assert.equal((await call(`/projects/${p.id}/subtasks`, 'POST', { title: 'Pages', unit: 'pages' })).status, 400);
    const { json: withSub } = await call(`/projects/${p.id}/subtasks`, 'POST', { title: 'Book hotel' });
    const sub = withSub.subtasks[0];
    assert.ok(sub);
    assert.equal((await call(`/subtasks/${sub.id}/progress`, 'PUT', { day: TODAY, amount: 3 })).status, 400);
    assert.equal((await call(`/projects/${p.id}`, 'DELETE')).status, 204);
    assert.equal((await call(`/projects/${p.id}`)).status, 404);
    assert.equal(journal.subtask(sub.id), null);
  });
});

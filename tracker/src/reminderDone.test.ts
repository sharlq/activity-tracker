import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Journal } from './journal.ts';
import { Logger } from './logger.ts';
import { toastXml } from './notify.ts';
import { buildDoneProgram, doneUrl } from './reminderDone.ts';
import { reminderToast, testReminder } from './reminderToast.ts';

const KEY = '0123456789abcdef0123456789abcdef';

describe('recording Done on reminders', () => {
  let dir: string;
  let journal: Journal;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'raqib done '));
    journal = new Journal(join(dir, 'data.db'));
  });
  afterEach(() => {
    journal.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const pills = () => journal.addReminder('Pills', { type: 'at', times: ['10:00'], days: [] }, true, 0);

  it('keeps the first press, for that notification only', () => {
    const { id } = pills();
    const first = journal.addReminderFire(id, 100, 110);
    journal.addReminderFire(id, 200, 210);
    assert.equal(journal.markReminderDone(first, 150), true);
    assert.equal(journal.markReminderDone(first, 190), true);
    assert.equal(journal.markReminderDone(KEY, 190), false);
    assert.deepEqual(journal.reminderFires(0, 1000), [
      { reminderId: id, slot: 100, shownAt: 110, doneAt: 150 },
      { reminderId: id, slot: 200, shownAt: 210, doneAt: null },
    ]);
    assert.equal(journal.reminderFires(101, 200).length, 0);
  });

  it('forgets the presses of a deleted reminder', () => {
    const { id } = pills();
    journal.addReminderFire(id, 100, 110);
    assert.equal(journal.deleteReminder(id), true);
    assert.deepEqual(journal.reminderFires(0, 1000), []);
  });

  it('makes Done report back with a key, and only close the notification without one', () => {
    const r = pills();
    assert.match(toastXml(reminderToast(r, 0, 0, KEY)), new RegExp(`activationType="protocol" arguments="${doneUrl(KEY)}" content="Done"`));
    assert.match(toastXml(reminderToast(r, 0, 0)), /arguments="dismiss" content="Done"/);
  });

  it('says on a test notification that Done is not recorded', () => {
    assert.match(toastXml(reminderToast(pills(), 0, 0, undefined, true)), /pressing Done here is not recorded/);
  });

  it('shows a single test from the window without scheduling a fire or recording Done', async () => {
    const logger = new Logger({ file: join(dir, 'test.log') });
    const sent: string[] = [];
    const reminder = pills();
    await testReminder(reminder, { show: async (toast) => { sent.push(toastXml(toast)); } }, logger);
    assert.equal(sent.length, 1);
    assert.match(sent[0]!, /arguments="dismiss" content="Done"/);
    assert.doesNotMatch(sent[0]!, /raqib-done:/);
    assert.deepEqual(journal.reminder(reminder.id), reminder);
    assert.deepEqual(journal.reminderFires(0, Date.now() + 1), []);
    await assert.rejects(testReminder(reminder, undefined, logger), /unavailable/);
  });

  it('keeps the scheduled time, snooze options and a distinct Done action', () => {
    const slot = new Date(2026, 11, 12, 10, 15).getTime();
    const xml = toastXml(reminderToast(pills(), slot, slot, KEY));
    assert.match(xml, /<text hint-maxLines="2">Pills<\/text><text>Scheduled for 10:15<\/text>/);
    assert.match(xml, /useButtonStyle="true"/);
    assert.match(xml, /content="Done" hint-buttonStyle="Success"/);
    assert.match(xml, /defaultInput="10"/);
    assert.deepEqual([...xml.matchAll(/<selection id="(\d+)"/g)].map((m) => m[1]), ['5', '10', '30', '60']);
    assert.match(toastXml(reminderToast(pills(), slot, slot + 360_000)), /Was due at 10:15/);
  });

  it('uses local round illustrations for reminders only', () => {
    const r = pills();
    for (const [text, asset] of Object.entries({
      Pills: 'pill', 'اشرب الماء': 'drop', 'Rest your eyes': 'eye', 'Stand up and stretch': 'stretch', 'Call home': 'bell',
    })) {
      const xml = toastXml(reminderToast({ ...r, text }, 0, 0));
      assert.match(xml, /placement="appLogoOverride" hint-crop="circle" src="file:\/\/\//);
      assert.ok(xml.includes(`/ui/${asset}.png"`));
    }
    assert.doesNotMatch(toastXml({ title: 'Day', lines: [] }), /appLogoOverride|useButtonStyle|hint-maxLines/);
  });

  it('runs with the key, and only a well-formed one', { skip: process.platform !== 'win32' }, async () => {
    const out = join(dir, 'args.txt');
    const main = join(dir, 'main.cjs');
    writeFileSync(main, `require('node:fs').writeFileSync(${JSON.stringify(out)}, [...process.argv.slice(2), process.env.ACTIVITY_TRACKER_HOME].join('|'))`);
    const program = await buildDoneProgram(dir, process.execPath, main, { ACTIVITY_TRACKER_HOME: 'C:\\My "رقيب" data' });
    assert.equal(spawnSync(program, [doneUrl(KEY)]).status, 0);
    assert.equal(readFileSync(out, 'utf8'), `reminder-done|${KEY}|C:\\My "رقيب" data`);
    rmSync(out);
    for (const bad of [`${doneUrl(KEY)}&calc`, 'raqib-done:', `raqib-done:${KEY} x`]) {
      assert.equal(spawnSync(program, [bad]).status, 1);
      assert.throws(() => readFileSync(out));
    }
  });
});

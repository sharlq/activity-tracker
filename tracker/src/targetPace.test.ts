import assert from 'node:assert/strict';
import test from 'node:test';
import { suggestTargets } from './targetPace.ts';

const dates = ['2026-12-21', '2026-12-22', '2026-12-23'];
const budget = { from: '09:00', until: '10:00', dailyMinutes: 60, minutesPerUnit: 10 };
const at = (day: number, hour: number, min = 0) => new Date(2026, 11, day, hour, min).getTime();

test('time left, overlapping plans, overnight blocks and indivisible gaps limit suggestions', () => {
  const blocks = [
    { start: at(21, 9, 35), end: at(21, 9, 55) },
    { start: at(21, 9, 45), end: at(21, 9, 50) },
    { start: at(21, 23), end: at(22, 9, 30) },
  ];
  const plan = suggestTargets(dates, 12, dates[1]!, budget, blocks, at(21, 9, 30));
  assert.deepEqual(plan.rows.map((r) => [r.minutes, r.extra]), [[10, 0], [30, 3], [60, 6]]);
  assert.equal(plan.unscheduled, 3);
  assert.equal(plan.afterDeadline, 6);
});

test('larger windows get more work, with earlier days breaking ties and no unnecessary late work', () => {
  const plan = suggestTargets(dates, 6, dates[1]!, budget, [], at(21, 9, 30));
  assert.deepEqual(plan.rows.map((r) => r.extra), [2, 4, 0]);
  assert.equal(plan.afterDeadline, 0);
  assert.equal(plan.unscheduled, 0);
  const capped = suggestTargets(dates, 5, null, { ...budget, dailyMinutes: 3, minutesPerUnit: 1.5 }, [], at(21, 8));
  assert.deepEqual(capped.rows.map((r) => [r.capacity, r.extra]), [[2, 2], [2, 2], [2, 1]]);
});

test('a closed window cannot accept new work, even on an overdue project', () => {
  const plan = suggestTargets(dates, 4, '2026-12-18', budget, [], at(23, 10));
  assert.equal(plan.unscheduled, 4);
  assert.equal(plan.afterDeadline, 0);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fiveZones, hrStats, maxHrFrom, sliceSeries, zoneBpm, zoneOf } from './heartZones.ts';

test('zones 1–5 are 50, 60, 70, 80 and 90% of max heart rate', () => {
  assert.deepEqual(zoneBpm(190), [
    { zone: 1, min: 95, max: 113 },
    { zone: 2, min: 114, max: 132 },
    { zone: 3, min: 133, max: 151 },
    { zone: 4, min: 152, max: 170 },
    { zone: 5, min: 171, max: 190 },
  ]);
  assert.deepEqual([90, 95, 114, 133, 152, 171, 200].map((b) => zoneOf(b, 190)), [0, 1, 2, 3, 4, 5, 5]);
});

test('time in each zone adds up the steps, and leaves out gaps and rest', () => {
  const series = { start: 0, step: 10, bpm: [80, 100, 120, null, 140, 160, 180, 185] };
  assert.deepEqual(fiveZones(series, 190), [10, 10, 10, 10, 20]);
  assert.equal(fiveZones(series, null), null);
  assert.equal(fiveZones({ start: 0, step: 10, bpm: [null] }, 190), null);
  assert.deepEqual(hrStats(series), { avg: (80 + 100 + 120 + 140 + 160 + 180 + 185) / 7, max: 185 });
});

test('a workout’s part of the day', () => {
  const day = { start: 0, step: 60, bpm: [1, 2, 3, 4, 5, 6] };
  assert.deepEqual(sliceSeries(day, 120_000, 240_000).bpm, [3, 4]);
  assert.deepEqual(sliceSeries(day, 90_000, 250_000).bpm, [2, 3, 4, 5]);
});

test('max heart rate: yours, else the band’s, else none', () => {
  assert.deepEqual(maxHrFrom(192, 186), { maxHr: 192, source: 'set' });
  assert.deepEqual(maxHrFrom(null, 186), { maxHr: 186, source: 'band' });
  assert.deepEqual(maxHrFrom(undefined, undefined), { maxHr: null, source: null });
});

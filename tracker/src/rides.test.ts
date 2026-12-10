import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseRideLog, recordRides } from './rides.ts';

const t = (hm: string) => Date.parse(`2026-12-10T${hm}:00+03:00`);
const line = (kind: string, hm: string) => `${kind} 2026-12-10T${hm}:00+03:00`;

describe('car ride log', () => {
  it('pairs starts with ends', () => {
    const r = parseRideLog([line('start', '07:30'), line('end', '07:55'), line('start', '16:05'), line('end', '16:40')].join('\n'), null);
    assert.deepEqual(r.rides, [{ start: t('07:30'), end: t('07:55') }, { start: t('16:05'), end: t('16:40') }]);
    assert.equal(r.openStart, null);
  });

  it('joins rides split by a short Bluetooth drop, and drops very short ones', () => {
    const r = parseRideLog([line('start', '07:30'), line('end', '07:40'), line('start', '07:42'), line('end', '07:55'), line('start', '12:00'), line('end', '12:01')].join('\r\n'), null);
    assert.deepEqual(r.rides, [{ start: t('07:30'), end: t('07:55') }]);
  });

  it('keeps a start with no end yet, and finishes it from the next log', () => {
    const first = parseRideLog(line('start', '17:00'), null);
    assert.deepEqual(first.rides, []);
    assert.equal(first.openStart, t('17:00'));
    const second = parseRideLog(line('end', '17:20'), first.openStart);
    assert.deepEqual(second.rides, [{ start: t('17:00'), end: t('17:20') }]);
    assert.equal(second.openStart, null);
  });

  it('skips lines it does not understand and ends with no start', () => {
    const r = parseRideLog(['hello', line('end', '08:00'), 'start yesterday-ish', ''].join('\n'), null);
    assert.deepEqual(r.rides, []);
    assert.equal(r.skipped, 2);
  });

  it('saves rides as Car entries under commute, once', () => {
    const values = new Map<string, unknown>();
    const entries: Array<{ start: number; end: number; label: string; category: string | null }> = [];
    const journal = {
      get: (k: string) => values.get(k),
      set: (k: string, v: unknown) => void values.set(k, v),
      addEntry: (e: (typeof entries)[number]) => {
        if (!entries.some((x) => x.start === e.start && x.end === e.end && x.label === e.label)) entries.push(e);
      },
    };
    const now = t('18:00');
    assert.deepEqual(recordRides(journal, [line('start', '07:30'), line('end', '07:55'), line('start', '17:40')].join('\n'), now), { added: 1, open: true, skipped: 0 });
    // Five minutes either side, for getting into the car and out of it.
    assert.deepEqual(entries, [{ start: t('07:25'), end: t('08:00'), label: 'Car', category: 'commute' }]);
    recordRides(journal, line('end', '17:58'), now);
    assert.equal(entries.length, 2);
    assert.deepEqual(entries[1], { start: t('17:35'), end: t('18:03'), label: 'Car', category: 'commute' });
  });
});

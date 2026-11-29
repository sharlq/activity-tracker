// Heart-rate zones 1 to 5, as a share of your max heart rate, worked out from the band's heart
// rate (googleHealth.ts keeps it as a series: the average bpm over each few seconds).
//
//   Zone 1  50–60%   very light: warm-up, recovery
//   Zone 2  60–70%   light: easy, long and steady
//   Zone 3  70–80%   moderate: aerobic, comfortably hard
//   Zone 4  80–90%   hard: threshold
//   Zone 5  90–100%  maximum: all-out
//
// Max heart rate is the one you set (raqib fitbit max 192), or else the top of the band's
// peak zone, which Fitbit works out from your age.

/** Heart rate over a span: the average bpm of each `step` seconds from `start`, null where there's none. */
export interface HrSeries {
  start: number;
  step: number;
  bpm: (number | null)[];
}

/** Seconds in zones 1 to 5 (index 0 is Zone 1). */
export type FiveZones = [number, number, number, number, number];

/** Where each zone starts, as a share of max heart rate; Zone 5 runs to the max and past it. */
export const ZONE_STARTS = [0.5, 0.6, 0.7, 0.8, 0.9] as const;
export const ZONE_LABELS = ['Very light', 'Light', 'Moderate', 'Hard', 'Maximum'] as const;

export const MAX_HR_KEY = 'wearable.maxHr';

/** The bpm each zone runs from and to, for a max heart rate. */
export function zoneBpm(maxHr: number): { zone: number; min: number; max: number }[] {
  return ZONE_STARTS.map((share, i) => ({ zone: i + 1, min: Math.round(maxHr * share), max: i === 4 ? Math.round(maxHr) : Math.round(maxHr * (ZONE_STARTS[i + 1] as number)) - 1 }));
}

/** Which zone (1–5) a heart rate is in; 0 below Zone 1. */
export function zoneOf(bpm: number, maxHr: number): number {
  const share = bpm / maxHr;
  for (let i = ZONE_STARTS.length - 1; i >= 0; i--) if (share >= (ZONE_STARTS[i] as number)) return i + 1;
  return 0;
}

/** Seconds in each zone over a series; null when it has no heart rate at all. */
export function fiveZones(series: HrSeries | null, maxHr: number | null): FiveZones | null {
  if (!series || !maxHr || !series.bpm.some((b) => b !== null)) return null;
  const out: FiveZones = [0, 0, 0, 0, 0];
  for (const bpm of series.bpm) {
    if (bpm === null) continue;
    const z = zoneOf(bpm, maxHr);
    if (z > 0) out[z - 1] = (out[z - 1] as number) + series.step;
  }
  return out;
}

/** The part of a series between two times (a workout inside a day's series). */
export function sliceSeries(series: HrSeries, from: number, to: number): HrSeries {
  const first = Math.max(0, Math.floor((from - series.start) / (series.step * 1000)));
  const last = Math.min(series.bpm.length, Math.ceil((to - series.start) / (series.step * 1000)));
  return { start: series.start + first * series.step * 1000, step: series.step, bpm: series.bpm.slice(first, Math.max(first, last)) };
}

/** Average and top heart rate over a series. */
export function hrStats(series: HrSeries | null): { avg: number | null; max: number | null } {
  const values = (series?.bpm ?? []).filter((b): b is number => b !== null);
  return values.length ? { avg: values.reduce((a, b) => a + b, 0) / values.length, max: Math.max(...values) } : { avg: null, max: null };
}

export function parseSeries(text: unknown): HrSeries | null {
  if (typeof text !== 'string') return null;
  try {
    const s = JSON.parse(text) as HrSeries;
    return typeof s.start === 'number' && typeof s.step === 'number' && Array.isArray(s.bpm) ? s : null;
  } catch {
    return null;
  }
}

/** Max heart rate: yours if set, else the band's (the top of its peak zone), else null. */
export function maxHrFrom(set: unknown, bandPeakMax: number | null | undefined): { maxHr: number | null; source: 'set' | 'band' | null } {
  if (typeof set === 'number' && set >= 100 && set <= 240) return { maxHr: set, source: 'set' };
  if (typeof bandPeakMax === 'number' && bandPeakMax >= 100 && bandPeakMax <= 240) return { maxHr: bandPeakMax, source: 'band' };
  return { maxHr: null, source: null };
}

// Time between logging sets: when you tapped "Log set" for one, then the next, in the same
// workout (whatever the exercise). When the rest timer's Skip/Done was pressed after a set
// (restEnd), the rest stops there, so the set itself isn't counted as rest; without it,
// it's the rest plus the set, from the taps, right even when the timer was missed.

/** Seconds of rest before each set, since the one logged before it; null for the first, or without a time. */
export function gapsBetweenSets<T extends { num: number; at: number | null; restEnd?: number | null }>(sets: readonly T[]): Map<number, number | null> {
  const timed = sets.filter((s): s is T & { at: number } => typeof s.at === 'number').sort((a, b) => a.at - b.at || a.num - b.num);
  const out = new Map<number, number | null>(sets.map((s) => [s.num, null]));
  for (let i = 1; i < timed.length; i++) {
    const prev = timed[i - 1] as T & { at: number };
    const cur = timed[i] as T & { at: number };
    const until = typeof prev.restEnd === 'number' && prev.restEnd >= prev.at ? Math.min(prev.restEnd, cur.at) : cur.at;
    out.set(cur.num, Math.round((until - prev.at) / 1000));
  }
  return out;
}

/** The average of the gaps there are, in whole seconds; null with none. */
export function averageGap(gaps: readonly (number | null)[]): number | null {
  const list = gaps.filter((g): g is number => g !== null);
  return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null;
}

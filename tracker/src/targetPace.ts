import type { PlanBlock } from './journal.ts';

export interface PaceBudget {
  from: string;
  until: string;
  dailyMinutes: number;
  minutesPerUnit: number;
}

// Both flexible and fixed blocks occupy time. Count each occupied minute once,
// including the tail of a block that began the previous evening.
function capacity(day: string, budget: PaceBudget, blocks: readonly Pick<PlanBlock, 'start' | 'end'>[], now: number) {
  let cursor = Math.max(now, new Date(day + 'T' + budget.from).getTime());
  const end = new Date(day + 'T' + budget.until).getTime();
  const unit = Math.round(budget.minutesPerUnit * 60_000);
  let free = 0;
  let units = 0;
  const gap = (until: number) => {
    const ms = Math.max(0, until - cursor);
    free += ms;
    // A single unit must fit inside a gap. Two five-minute breaks do not
    // make a ten-minute slot.
    units += Math.floor(ms / unit);
  };
  for (const block of blocks) {
    if (block.start >= end) break;
    if (block.end <= cursor) continue;
    gap(block.start);
    cursor = block.end;
  }
  gap(end);
  const minutes = Math.min(budget.dailyMinutes, Math.floor(free / 60_000));
  return { day, minutes, capacity: Math.min(units, Math.floor(minutes * 60_000 / unit)), extra: 0 };
}

// Allocate in proportion to usable time. Largest remainders get the last
// whole units, with earlier dates winning ties. Never exceed a day's limit.
function allocate(rows: ReturnType<typeof capacity>[], remaining: number) {
  const total = rows.reduce((sum, row) => sum + row.capacity, 0);
  if (!total || !remaining) return remaining;
  const count = Math.min(remaining, total);
  let left = count;
  const ranked = rows.map((row) => {
    const share = count * row.capacity;
    row.extra = Math.floor(share / total);
    left -= row.extra;
    return { row, remainder: share % total };
  }).sort((a, b) => b.remainder - a.remainder);
  for (const { row } of ranked.slice(0, left)) row.extra++;
  return remaining - count;
}

export function suggestTargets(dates: string[], available: number, due: string | null, budget: PaceBudget,
  blocks: readonly Pick<PlanBlock, 'start' | 'end'>[], now: number) {
  const ordered = [...blocks].sort((a, b) => a.start - b.start);
  const rows = dates.slice().sort().map((day) => capacity(day, budget, ordered, now));
  const before = rows.filter((row) => !due || row.day <= due);
  const late = allocate(before, available);
  const unscheduled = allocate(rows.slice(before.length), late);
  return { rows, unscheduled, afterDeadline: late - unscheduled };
}

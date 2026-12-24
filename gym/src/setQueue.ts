// Each tap has its own key so closing a second tab cannot overwrite a new set.
// The deployment is a single personal gym. Never copy the gym password into a row.
export interface PendingSet {
  requestId: string;
  date: string;
  dayNum: number;
  expectedWorkout?: number;
  exerciseNum: number;
  name: string;
  weight: number;
  reps: number;
  at: number;
}

export function requestId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function forDay(queue: PendingSet[], date: string, day: number) {
  return queue.filter((p) => p.date === date && p.dayNum === day);
}

export class SetQueue {
  readonly prefix: string;
  readonly savedKey: string;
  readonly storage: () => Storage;
  rows: PendingSet[] = [];
  readonly sending = new Set<string>();
  readonly failed = new Map<string, string>();
  storageError = false;
  lastSaved = 0;

  constructor(deployment: string, storage: () => Storage) {
    this.prefix = 'gym.' + deployment + '.set.';
    this.savedKey = 'gym.' + deployment + '.lastSaved';
    this.storage = storage;
    this.reload();
  }

  reload() {
    try {
      const db = this.storage();
      const rows: PendingSet[] = [];
      this.storageError = false;
      for (let i = 0; i < db.length; i++) {
        const k = db.key(i);
        if (!k?.startsWith(this.prefix)) continue;
        try {
          const p: PendingSet = JSON.parse(db.getItem(k)!);
          if (!p || !/^[a-f0-9]{32}$/.test(p.requestId) || k !== this.prefix + p.requestId ||
            !/^\d{4}-\d{2}-\d{2}$/.test(p.date) || typeof p.name !== 'string' ||
            ![p.dayNum, p.exerciseNum, p.reps, p.at].every(Number.isSafeInteger) ||
            (p.expectedWorkout !== undefined && !Number.isSafeInteger(p.expectedWorkout)) ||
            !Number.isFinite(p.weight)) throw new Error();
          rows.push(p);
        } catch { this.storageError = true; } // Keep unreadable data for recovery.
      }
      this.rows = rows.sort((a, b) => a.at - b.at);
      this.lastSaved = Number(db.getItem(this.savedKey)) || this.lastSaved;
    } catch { this.storageError = true; }
  }

  add(row: PendingSet) {
    // Do not advance the workout or start rest unless the browser accepted the write.
    this.storage().setItem(this.prefix + row.requestId, JSON.stringify(row));
    this.rows.push(row);
  }

  remove(id: string) {
    this.storage().removeItem(this.prefix + id);
    this.rows = this.rows.filter((p) => p.requestId !== id);
    this.failed.delete(id);
  }

  async send<T>(row: PendingSet, upload: (row: PendingSet) => Promise<T>, explain: (err: unknown) => string) {
    const id = row.requestId;
    if (this.sending.has(id) || !this.rows.some((p) => p.requestId === id)) return;
    this.sending.add(id);
    this.failed.delete(id);
    try {
      const result = await upload(row);
      this.remove(id);
      this.lastSaved = Date.now();
      try { this.storage().setItem(this.savedKey, String(this.lastSaved)); } catch { /* best effort */ }
      return result;
    } catch (err) {
      this.failed.set(id, explain(err));
    } finally {
      this.sending.delete(id);
    }
  }
}

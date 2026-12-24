import { pause, pausedUntil, resume } from './control.ts';
import { loadGoogleClient, loadToken } from './googleHealth.ts';
import { loadGymTarget } from './gymSync.ts';
import type { Journal } from './journal.ts';
import { orderSettings } from './orders.ts';

export type Integration = 'gym' | 'fitbit' | 'orders';
type History = { at: number; success: number | null; result: 'ok' | 'partial' | 'failed' };
type Options = { gymSync?: boolean; fitbitSync?: boolean; orders?: boolean };

/** Keep credentials and raw error messages out of the UI. Switches only affect
 * the running service, never erase the user's connection files. */
export function privacyControls(journal: Journal, dir: string, options: Options,
  recording: () => 'recording' | 'locked' | 'error', now = Date.now) {
  const busy = new Set<Integration>();
  function enabled(name: Integration) {
    try {
      return journal.get('privacy.off.' + name) !== true && (name !== 'orders' || orderSettings(dir).enabled);
    } catch {
      return false;
    }
  }
  function history(name: Integration) {
    return journal.get('privacy.history.' + name) as History | undefined;
  }
  async function monitor<T>(name: Integration, job: () => Promise<T>, complete: (value: T) => boolean): Promise<T> {
    busy.add(name);
    let result: History['result'] = 'failed';
    try {
      const value = await job();
      result = complete(value) ? 'ok' : 'partial';
      return value;
    } finally {
      busy.delete(name);
      const at = now();
      try {
        journal.set('privacy.history.' + name, { at, result, success: result === 'ok' ? at : history(name)?.success ?? null });
      } catch {
        // A background request can finish after shutdown has closed the journal.
      }
    }
  }
  function status() {
    let gymHost: string | null = null;
    let gymProblem = false;
    let fitbit = false;
    let fitbitProblem = false;
    try {
      const target = loadGymTarget(dir);
      if (target) gymHost = new URL(target.url).host;
    } catch { gymProblem = true; }
    try { fitbit = !!loadGoogleClient(dir) && !!loadToken(dir); } catch { fitbitProblem = true; }
    const row = (name: Integration, configured: boolean, problem: boolean, destination: string | null) => ({
      name, configured, problem, destination, enabled: configured && enabled(name),
      busy: busy.has(name), history: history(name) ?? null,
    });
    const until = pausedUntil(dir, now());
    return {
      recording: until === null ? recording() : 'paused', until,
      services: [
        row('gym', !!gymHost && !!options.gymSync, gymProblem, gymHost),
        row('fitbit', fitbit && !!options.fitbitSync, fitbitProblem, 'Google Health'),
        row('orders', !!gymHost && !!options.orders && orderSettings(dir).enabled, gymProblem, gymHost),
      ],
    };
  }
  return {
    enabled, monitor, status,
    switchService(name: Integration, on: boolean) { journal.set('privacy.off.' + name, !on); },
    pauseFor(minutes: number) {
      if (minutes === 0) resume(dir);
      else pause(dir, now() + minutes * 60_000);
    },
  };
}

// Scheduled and test reminders use the same Windows notification layout.
import { HttpError } from './api.ts';
import type { Reminder } from './journal.ts';
import type { Logger } from './logger.ts';
import type { Notifier, Toast } from './notify.ts';
import { doneUrl } from './reminderDone.ts';

const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** With a key, Done reports back so the press is recorded; without one it only closes the notification. */
export function reminderToast(reminder: Reminder, slot: number, now: number, key?: string, test = false): Toast {
  const late = now - slot > 5 * 60_000;
  return {
    title: reminder.text,
    lines: [test ? 'Test · pressing Done here is not recorded' : `${late ? 'Was due at' : 'Scheduled for'} ${clock(slot)}`],
    reminder: true,
    actions: [
      { kind: 'snooze', label: 'Snooze' },
      key === undefined ? { kind: 'dismiss', label: 'Done', success: true } : { kind: 'open', label: 'Done', success: true, url: doneUrl(key) },
    ],
  };
}

export async function testReminder(reminder: Reminder, notifier: Notifier | undefined, logger: Logger): Promise<void> {
  if (!notifier) throw new HttpError(503, 'Reminders are unavailable on this PC');
  const at = Date.now();
  try {
    await notifier.show(reminderToast(reminder, at, at, undefined, true));
  } catch (error) {
    logger.error('Could not show the test reminder', error);
    throw new HttpError(503, 'Windows could not show the test reminder');
  }
}

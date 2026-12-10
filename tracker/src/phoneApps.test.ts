import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isPhoneEntry } from './report/multitask.ts';
import { appCategory, appLabel, recordAppEvents, sessionsFromAppEvents } from './phoneApps.ts';

const t = (hms: string) => Date.parse(`2026-12-10T${hms}+03:00`);

describe('phone app sessions', () => {
  it('pairs opens with closes per app, joining quick returns and dropping glances', () => {
    const { sessions, open } = sessionsFromAppEvents(
      [
        { app: 'Instagram', kind: 'open', at: t('21:00:00') },
        { app: 'Instagram', kind: 'close', at: t('21:10:00') },
        { app: 'Instagram', kind: 'open', at: t('21:10:30') },
        { app: 'Instagram', kind: 'close', at: t('21:15:00') },
        { app: 'YouTube', kind: 'open', at: t('21:20:00') },
        { app: 'YouTube', kind: 'close', at: t('21:20:05') },
        { app: 'TikTok', kind: 'open', at: t('22:00:00') },
      ],
      {},
    );
    assert.deepEqual(sessions, [{ app: 'Instagram', start: t('21:00:00'), end: t('21:15:00') }]);
    assert.deepEqual(open, { tiktok: { app: 'TikTok', at: t('22:00:00') } });
  });

  it('saves Phone entries that land in the Phone lane, with categories, once', () => {
    const values = new Map<string, unknown>();
    const entries: Array<{ start: number; end: number; label: string; category: string | null }> = [];
    const journal = {
      get: (k: string) => values.get(k),
      set: (k: string, v: unknown) => void values.set(k, v),
      addEntry: (e: (typeof entries)[number]) => void (entries.some((x) => x.start === e.start && x.label === e.label) || entries.push(e)),
    };
    const now = t('23:00:00');
    recordAppEvents(journal, [{ app: 'TikTok', kind: 'open', at: t('22:00:00') }], now);
    assert.equal(entries.length, 0);
    assert.deepEqual(recordAppEvents(journal, [{ app: 'tiktok', kind: 'close', at: t('22:25:00') }], now), { added: 1 });
    assert.deepEqual(entries, [{ start: t('22:00:00'), end: t('22:25:00'), label: 'Phone: TikTok', category: 'social media' }]);
    assert.equal(isPhoneEntry(entries[0] as { label: string }), true);
    assert.equal(isPhoneEntry({ label: appLabel('WhatsApp') }), true);
  });

  it('knows the usual distracting apps', () => {
    assert.equal(appCategory('YouTube'), 'video');
    assert.equal(appCategory('instagram'), 'social media');
    assert.equal(appCategory('WhatsApp'), null);
  });
});

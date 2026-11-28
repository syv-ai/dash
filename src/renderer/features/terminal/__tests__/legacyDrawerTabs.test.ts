import { describe, expect, it } from 'vitest';
import { legacyShellTabEntries } from '../legacyDrawerTabs';

describe('legacyShellTabEntries (one-time drawer-tab move to main)', () => {
  const storageOf = (items: Record<string, string>) => {
    const keys = Object.keys(items);
    return {
      length: keys.length,
      key: (i: number) => keys[i] ?? null,
      getItem: (k: string) => items[k] ?? null,
    };
  };

  it('reads each task’s tabs with positions, default labels and the active tab', () => {
    const out = legacyShellTabEntries(
      storageOf({
        'shellTabs:t1': JSON.stringify([{ id: 's1', label: 'dev' }, { id: 's2' }]),
        'shellActiveTab:t1': 's2',
        other: 'x',
      }),
    );
    expect(out).toEqual([
      {
        taskId: 't1',
        tabs: [
          { id: 's1', kind: 'shell', label: 'dev', position: 0 },
          { id: 's2', kind: 'shell', label: '2', position: 1 },
        ],
        activeTabId: 's2',
      },
    ]);
  });

  it('skips corrupt and non-array entries, keeping the rest', () => {
    const out = legacyShellTabEntries(
      storageOf({
        'shellTabs:bad': '{nope',
        'shellTabs:obj': '{"a":1}',
        'shellTabs:ok': '[]',
      }),
    );
    expect(out).toEqual([{ taskId: 'ok', tabs: [], activeTabId: null }]);
  });

  it('finds nothing in clean storage', () => {
    expect(legacyShellTabEntries(storageOf({}))).toEqual([]);
  });
});

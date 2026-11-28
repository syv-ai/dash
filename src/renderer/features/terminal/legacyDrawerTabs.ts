import { ipc, type Unsubscribe } from '@renderer/platform';

export interface LegacyDrawerTabs {
  taskId: string;
  tabs: Array<{ id: string; kind: 'shell' | 'tui'; label: string; position: number }>;
  activeTabId: string | null;
}

/** The pre-SQLite drawer tabs (`shellTabs:<task>`, `shellActiveTab:<task>`)
 *  still in storage, for the one-time move to main. Corrupt entries are skipped. */
export function legacyShellTabEntries(
  storage: Pick<Storage, 'length' | 'key' | 'getItem'>,
): LegacyDrawerTabs[] {
  const entries: LegacyDrawerTabs[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key?.startsWith('shellTabs:')) continue;
    const taskId = key.slice('shellTabs:'.length);
    try {
      const raw = JSON.parse(storage.getItem(key) ?? '[]');
      if (!Array.isArray(raw)) continue;
      entries.push({
        taskId,
        tabs: raw.map((t: { id: string; label?: string }, idx: number) => ({
          id: t.id,
          kind: 'shell' as const,
          label: t.label ?? String(idx + 1),
          position: idx,
        })),
        activeTabId: storage.getItem(`shellActiveTab:${taskId}`),
      });
    } catch {
      /* skip corrupted */
    }
  }
  return entries;
}

/**
 * One-time move of the drawer tabs from localStorage to main's drawer_tabs
 * table: scrape the old `shellTabs:*` / `shellActiveTab:*` keys, hand them to
 * main, and delete them once it took them, so later launches do nothing.
 */
export function moveLegacyDrawerTabs(): Unsubscribe {
  let stopped = false;
  const entries = legacyShellTabEntries(window.localStorage);
  if (entries.length === 0) return () => {};
  void ipc()
    .drawerTabsBulkUpsert(entries)
    .then((resp) => {
      if (stopped || !resp.success) return;
      for (const e of entries) {
        window.localStorage.removeItem(`shellTabs:${e.taskId}`);
        window.localStorage.removeItem(`shellActiveTab:${e.taskId}`);
      }
    });
  return () => {
    stopped = true;
  };
}

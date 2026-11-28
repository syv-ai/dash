/**
 * A task's drawer tabs as main holds them: the rows, the active one, and which
 * main-spawned PTYs (service runs, side-car TUIs) are live. One resource per
 * task, refetched whenever main says the task's tabs or services changed or one
 * of its main-spawned PTYs exits. One watch per task holds main's change feed
 * and seeds the task's shell tab.
 */
import type { Tab } from '@shared/drawerTabs';
import {
  bus,
  createResource,
  createWatch,
  ipc,
  type Release,
  type Resource,
  type Unsubscribe,
} from '@renderer/platform';
import { taskShellId } from './engine/shellIds';
import { nextShellLabel } from './shellTabLabel';

export interface DrawerTabs {
  tabs: Tab[];
  activeTabId: string | null;
  /** Service and TUI tabs whose PTY main is running. */
  liveIds: string[];
}

/** What a task shows before its tabs load. */
export const NO_DRAWER_TABS: DrawerTabs = Object.freeze({
  tabs: [],
  activeTabId: null,
  liveIds: [],
}) as DrawerTabs;

/** Each task's tabs. A part main fails to answer keeps what the task had. */
export const drawerTabs: Resource<string, DrawerTabs> = createResource<string, DrawerTabs>({
  name: 'drawerTabs',
  key: (taskId) => taskId,
  fetch: async (taskId): Promise<DrawerTabs> => {
    const [list, active, live] = await Promise.all([
      ipc().drawerTabsList(taskId),
      ipc().drawerTabsGetActive(taskId),
      ipc().ptyListForTask(taskId, { kinds: ['tui', 'service'] }),
    ]);
    const had = drawerTabs.get(taskId).data ?? NO_DRAWER_TABS;
    return {
      tabs: list.success && list.data ? list.data : had.tabs,
      activeTabId: active.success ? (active.data ?? null) : had.activeTabId,
      liveIds: live.success && live.data ? live.data : had.liveIds,
    };
  },
});

/**
 * Gives the task its first shell tab if it has none. Checked by kind, not by
 * count: a TUI tab racing in first (a fresh task's onboarding) must not starve
 * the task of its shell. Lists, then adds: two calls.
 */
export async function seedShellTab(taskId: string, wanted: () => boolean = () => true) {
  const r = await ipc().drawerTabsList(taskId);
  if (!wanted()) return;
  if (r.success && r.data && !r.data.some((t) => t.kind === 'shell')) {
    await ipc().drawerTabsAdd(taskId, { kind: 'shell', label: '1', id: taskShellId(taskId) });
  }
}

/** A main-spawned PTY dying on its own sends no service change: refetch on
 *  each service or TUI tab's exit, so its live dot drops. */
function refetchOnExit(taskId: string): Unsubscribe {
  const exits = new Map<string, Unsubscribe>();
  const follow = () => {
    const tabs = drawerTabs.get(taskId).data?.tabs ?? [];
    const ids = new Set(tabs.filter((t) => t.kind !== 'shell').map((t) => t.id));
    for (const [id, off] of exits) {
      if (ids.has(id)) continue;
      off();
      exits.delete(id);
    }
    for (const id of ids) {
      if (!exits.has(id)) {
        exits.set(
          id,
          bus.on(`pty:exit:${id}`, () => drawerTabs.invalidate(taskId)),
        );
      }
    }
  };
  const off = drawerTabs.subscribe(taskId, follow);
  follow();
  return () => {
    off();
    for (const offExit of exits.values()) offExit();
    exits.clear();
  };
}

/** Main's change feed for a task's tabs, held while its drawer is mounted. */
export const drawerTabsFeed = createWatch<string>({
  key: (taskId) => taskId,
  start(taskId): Release {
    let held = true;
    void ipc().drawerTabsSubscribe(taskId);
    const refetch = () => drawerTabs.invalidate(taskId);
    const offs = [
      bus.on('drawerTabs:changed', (id) => {
        if (id === taskId) refetch();
      }),
      bus.on('ports:service:changed', ({ taskId: id }) => {
        if (id === taskId) refetch();
      }),
      refetchOnExit(taskId),
    ];
    void seedShellTab(taskId, () => held);
    return () => {
      held = false;
      for (const off of offs) off();
      void ipc().drawerTabsUnsubscribe(taskId);
    };
  },
});

/** The id for a new shell tab of the task. */
export const newShellTabId = (taskId: string): string => taskShellId(taskId, `t${Date.now()}`);

/** Adds shell tab `id` after the others (labelled one past the highest) and makes it active. */
export async function addShellTab(taskId: string, id: string, labels: string[]): Promise<void> {
  await ipc().drawerTabsAdd(taskId, { kind: 'shell', label: nextShellLabel(labels), id });
  void ipc().drawerTabsSetActive(taskId, id);
}

export function selectDrawerTab(taskId: string, tabId: string): void {
  void ipc().drawerTabsSetActive(taskId, tabId);
}

/** Closes the tab's row. A service tab's PTY died with its terminal, which
 *  bypasses ServiceRunner: tell it to let go, or its row keeps a dead "Stop". */
export function closeDrawerTab(taskId: string, tab: Pick<Tab, 'id' | 'kind'>): void {
  void ipc().drawerTabsClose(tab.id);
  if (tab.kind === 'service') void ipc().portsServiceReleaseTab(taskId, tab.id);
}

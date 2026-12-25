/**
 * A task's drawer tabs as main holds them: the rows, the active one, and which
 * main-spawned PTYs (service runs) are live. One resource per
 * task, refetched whenever main says the task's tabs or services changed or one
 * of its main-spawned PTYs exits. One watch per task holds main's change feed
 * and seeds the task's shell tab.
 */
import { caught } from '@shared/caught';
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
import { shellPtyId } from '@shared/ptyIds';

export interface DrawerTabs {
  tabs: Tab[];
  activeTabId: string | null;
  /** Service tabs whose PTY main is running. */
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
      ipc().invoke('drawerTabs:list', taskId),
      ipc().invoke('drawerTabs:getActive', taskId),
      ipc().invoke('pty:listForTask', taskId, { kinds: ['service'] }),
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
 * Gives the task its first shell tab if it has none (a service tab that
 * came first does not count). Main checks and adds in one call, so drawers on one
 * task in two windows cannot both add it (#117).
 */
export async function seedShellTab(taskId: string): Promise<void> {
  await ipc().invoke('drawerTabs:ensureShell', taskId, { id: shellPtyId(taskId), label: '1' });
}

/** A main-spawned PTY dying on its own sends no service change: refetch on
 *  each service tab's exit, so its live dot drops. */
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

/** Main asks a task's drawer to surface tab `tabId` (a service's Logs button); `reset`: it respawned that tab's PTY. */
export interface DrawerFocusRequest {
  tabId: string;
  reset: boolean;
}

const focusListeners = new Map<string, Set<(request: DrawerFocusRequest) => void>>();

/** Hear the focus requests for a task's drawer (what only the mounted drawer can do: expand, re-link). */
export function onDrawerFocusRequest(
  taskId: string,
  listener: (request: DrawerFocusRequest) => void,
): Unsubscribe {
  let listeners = focusListeners.get(taskId);
  if (!listeners) focusListeners.set(taskId, (listeners = new Set()));
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) focusListeners.delete(taskId);
  };
}

/** Main's change feed for a task's tabs, held while its drawer is mounted. */
export const drawerTabsFeed = createWatch<string>({
  key: (taskId) => taskId,
  start(taskId): Release {
    void ipc()
      .invoke('watch:hold', { kind: 'drawerTabs', taskId })
      .catch((err: unknown) => caught('drawerTabs.hold', err));
    const refetch = () => drawerTabs.invalidate(taskId);
    const offs = [
      bus.on('drawerTabs:changed', ({ taskId: id }) => {
        if (id === taskId) refetch();
      }),
      bus.on('service:changed', ({ taskId: id }) => {
        if (id === taskId) refetch();
      }),
      refetchOnExit(taskId),
      bus.on('service:focusTab', ({ taskId: id, tabId, reset }) => {
        if (id !== taskId) return;
        for (const listener of [...(focusListeners.get(taskId) ?? [])]) listener({ tabId, reset });
        selectDrawerTab(taskId, tabId);
      }),
    ];
    void seedShellTab(taskId);
    return () => {
      for (const off of offs) off();
      void ipc()
        .invoke('watch:release', { kind: 'drawerTabs', taskId })
        .catch((err: unknown) => caught('drawerTabs.release', err));
    };
  },
});

/** The id for a new shell tab of the task. */
export const newShellTabId = (taskId: string): string => shellPtyId(taskId, `t${Date.now()}`);

/**
 * Adds shell tab `id` after the others and makes it active. Its label is one
 * past the highest numeric one: counting the tabs would repeat a label after
 * a close (close "1" of "1", "2", add: another "2"). A service's label is
 * no number and counts for nothing.
 */
export async function addShellTab(taskId: string, id: string, labels: string[]): Promise<void> {
  const highest = Math.max(0, ...labels.map((l) => (/^\d+$/.test(l) ? Number(l) : 0)));
  await ipc().invoke('drawerTabs:add', taskId, { kind: 'shell', label: String(highest + 1), id });
  void ipc().invoke('drawerTabs:setActive', taskId, id);
}

export function selectDrawerTab(taskId: string, tabId: string): void {
  void ipc().invoke('drawerTabs:setActive', taskId, tabId);
}

/** Closes the tab's row. A service tab's PTY died with its terminal, which
 *  bypasses ServiceRunner: tell it to let go, or its row keeps a dead "Stop". */
export function closeDrawerTab(taskId: string, tab: Pick<Tab, 'id' | 'kind'>): void {
  void ipc().invoke('drawerTabs:close', tab.id);
  if (tab.kind === 'service') void ipc().invoke('service:releaseTab', taskId, tab.id);
}

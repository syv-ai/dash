import type { TextRange } from '@renderer/lib';
import { create } from 'zustand';
import {
  EMPTY_LAYOUT,
  activateTab,
  closeTab,
  closeTabs,
  focusGroup,
  followView,
  followedState,
  openPaths,
  openTab,
  parseLayout,
  pinTab,
  renderTab,
  reopenTab,
  retainTabs,
  serializeLayout,
  splitTab,
  type EditorLayout,
  type GroupIndex,
  type TabState,
} from './tabs/editorLayout';
import type { OpenOptions } from '@renderer/features/files';
import { storage, track, type StorageKey } from '@renderer/platform';
import type { LineRange } from '@shared/lineRange';

/** Show `path` at `range` once its pane has it on screen. */
export interface RevealRequest {
  key: string;
  group: GroupIndex;
  path: string;
  range: TextRange;
  nonce: number;
}

/** Unfold the tree down to `path` (a folder), e.g. after a tab turned out to
 *  name a directory. */
export interface ExpandFolderRequest {
  path: string;
  nonce: number;
}

/** The file `dashctl show` last put in a workspace's editor, while its tab is open. */
export interface Shown {
  path: string;
  /** Moves with each show: the pane reads the file again and applies it. */
  nonce: number;
  /** Lines to scroll to and highlight, in the source. */
  lines: LineRange | null;
  /** The sidebar has put it on screen (expanded, the list folded); until
   *  then it waits for its task to be the one open. */
  onScreen: boolean;
}

/** A tab closed by the person, to reopen where it was. */
export interface ClosedTab {
  group: GroupIndex;
  path: string;
  state: TabState | undefined;
}

/** Closed tabs kept per workspace, for reopening: the last few, in memory only. */
const CLOSED_KEPT = 20;

interface EditorTabsState {
  /** Per workspace (a task's id, or the modal's folder): its tabs and groups. */
  layouts: Record<string, EditorLayout>;
  reveal: RevealRequest | null;
  /** Start a workspace's layout: from storage when `persist`, else empty.
   *  A layout already in memory is kept. */
  load(key: string, persist: boolean): void;
  open(key: string, path: string, opts?: OpenOptions): void;
  activate(key: string, group: GroupIndex, path: string): void;
  close(key: string, group: GroupIndex, path: string): void;
  closeMany(key: string, group: GroupIndex, paths: string[]): void;
  /** Per workspace: the tabs closed (by `close` and `closeMany`), newest last. */
  closed: Record<string, readonly ClosedTab[]>;
  /** Open the tab closed last again, in its group, as it was shown. */
  reopen(key: string): void;
  pin(key: string, group: GroupIndex, path: string): void;
  /** Show the focused group's file in a second group too, as it is shown in the first. */
  split(key: string): void;
  /** Another view was picked: what tabs, open and closed, said of the last one ends. */
  followView(key: string): void;
  /** The person's own pick for the tab: rendered, or its source. */
  setRendered(key: string, group: GroupIndex, path: string, rendered: boolean): void;
  /** Close the tabs `keep` turns down (`retainTabs`). */
  retain(key: string, keep: Parameters<typeof retainTabs>[1]): void;
  focusGroup(key: string, group: GroupIndex): void;
  /** Open `path` in the focused group (as its preview unless `opts` say how), and reveal `range` there. */
  openAt(key: string, path: string, range: TextRange, opts?: OpenOptions): void;
  clearReveal(nonce: number): void;
  expandFolder: ExpandFolderRequest | null;
  requestExpandFolder(path: string): void;
  /** Per workspace: the file `dashctl show` put there last, while it is open. */
  shown: Record<string, Shown>;
  /** Show `path` in the workspace's focused group, as its preview tab (the
   *  next file shown takes its place unless the person kept it), rendered or
   *  in its source until the person says otherwise. */
  show(key: string, path: string, opts: { lines: LineRange | null; rendered: boolean }): void;
  /** The sidebar has put the workspace's shown file on screen. */
  markShownOnScreen(key: string, nonce: number): void;
}

/** A workspace's stored tabs and groups; empty when nothing is stored or it does not parse. */
const editorTabsKey = (key: string): StorageKey<EditorLayout> => ({
  name: `dash:editor-tabs:${key}`,
  decode: (raw) => parseLayout(raw) ?? EMPTY_LAYOUT,
  encode: serializeLayout,
});
/** Workspaces whose layout survives a restart (a task's; not the modal's). */
const persisted = new Set<string>();

function writeStored(key: string, layout: EditorLayout): void {
  if (persisted.has(key)) storage.set(editorTabsKey(key), layout);
}

let nonce = 0;

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const rest = { ...record };
  delete rest[key];
  return rest;
}

export const useEditorTabs = create<EditorTabsState>((set, get) => {
  // A shown file lasts while its tab is open; closing it ends it.
  const update = (key: string, fn: (layout: EditorLayout) => EditorLayout) => {
    const prev = get().layouts[key] ?? EMPTY_LAYOUT;
    const next = fn(prev);
    if (next === prev) return;
    const shown = get().shown[key];
    const ended = shown && !openPaths(next).includes(shown.path);
    set((s) => ({
      layouts: { ...s.layouts, [key]: next },
      ...(ended ? { shown: without(s.shown, key) } : {}),
    }));
    writeStored(key, next);
  };
  const openIn = (key: string, path: string, opts?: OpenOptions) => {
    update(key, (l) => openTab(l, path, opts));
    track('file_opened');
  };
  // The tabs of `paths` open in `group`, on the closed stack.
  const remember = (key: string, group: GroupIndex, paths: string[]) => {
    const from = get().layouts[key]?.groups[group];
    const gone = paths
      .filter((p) => from?.tabs.includes(p))
      .map((path) => ({ group, path, state: from?.states?.[path] }));
    if (gone.length === 0) return;
    set((s) => ({
      closed: { ...s.closed, [key]: [...(s.closed[key] ?? []), ...gone].slice(-CLOSED_KEPT) },
    }));
  };
  return {
    layouts: {},
    reveal: null,
    load: (key, persist) => {
      if (persist) persisted.add(key);
      if (get().layouts[key]) return;
      const layout = persist ? storage.get(editorTabsKey(key)) : EMPTY_LAYOUT;
      set((s) => ({ layouts: { ...s.layouts, [key]: layout } }));
    },
    open: openIn,
    shown: {},
    show: (key, path, { lines, rendered }) => {
      get().load(key, true);
      update(key, (l) =>
        openTab(l, path, { preview: true, onDisk: true, as: rendered ? 'rendered' : 'source' }),
      );
      set((s) => ({
        shown: {
          ...s.shown,
          [key]: { path, nonce: ++nonce, lines, onScreen: false },
        },
      }));
    },
    markShownOnScreen: (key, n) => {
      const p = get().shown[key];
      if (p?.nonce !== n || p.onScreen) return;
      set((s) => ({ shown: { ...s.shown, [key]: { ...p, onScreen: true } } }));
    },
    activate: (key, group, path) => update(key, (l) => activateTab(l, group, path)),
    close: (key, group, path) => {
      remember(key, group, [path]);
      update(key, (l) => closeTab(l, group, path));
    },
    closeMany: (key, group, paths) => {
      remember(key, group, paths);
      update(key, (l) => closeTabs(l, group, paths));
    },
    closed: {},
    reopen: (key) => {
      const stack = get().closed[key] ?? [];
      const last = stack.at(-1);
      if (!last) return;
      set((s) => ({ closed: { ...s.closed, [key]: stack.slice(0, -1) } }));
      update(key, (l) => reopenTab(l, last.group, last.path, last.state));
    },
    pin: (key, group, path) => update(key, (l) => pinTab(l, group, path)),
    split: (key) => {
      update(key, splitTab);
      track('file_opened');
    },
    followView: (key) => {
      update(key, followView);
      const closed = get().closed[key];
      if (!closed) return;
      const followed = closed.map((tab) => ({
        ...tab,
        state: tab.state && followedState(tab.state),
      }));
      set((s) => ({ closed: { ...s.closed, [key]: followed } }));
    },
    setRendered: (key, group, path, rendered) =>
      update(key, (l) => renderTab(l, group, path, rendered)),
    retain: (key, keep) => update(key, (l) => retainTabs(l, keep)),
    focusGroup: (key, group) => update(key, (l) => focusGroup(l, group)),
    openAt: (key, path, range, opts = { preview: true }) => {
      // A preview would hide the range.
      openIn(key, path, { ...opts, as: 'source' });
      const group = (get().layouts[key] ?? EMPTY_LAYOUT).focused;
      set({ reveal: { key, group, path, range, nonce: ++nonce } });
    },
    clearReveal: (n) => {
      if (get().reveal?.nonce === n) set({ reveal: null });
    },
    expandFolder: null,
    requestExpandFolder: (path) => set({ expandFolder: { path, nonce: ++nonce } }),
  };
});

/** A workspace's layout (the empty one until it loads). */
export function selectLayout(key: string) {
  return (s: EditorTabsState): EditorLayout => s.layouts[key] ?? EMPTY_LAYOUT;
}

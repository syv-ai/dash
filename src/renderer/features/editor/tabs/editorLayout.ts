import type { OpenOptions } from '@renderer/features/files';

/*
 * The editor's tabs and groups, as plain data: at most two groups side by
 * side, each an ordered list of open files (repo-relative paths) with one
 * active. Pure, so the rules are tested without a DOM; the store applies them.
 *
 * Preview tabs work as in VS Code: a file opened in passing (a single click,
 * go to definition) takes the group's one preview tab, replacing whatever it
 * showed; editing it, double-clicking it or opening it for good keeps it.
 */

export type GroupIndex = 0 | 1;

/** A tab's own state, one record that goes where the tab goes: a split copies it, a closed tab
 *  comes back with it, and every open of the file starts a new one. Not kept over a restart. */
export interface TabState {
  /** What its file was opened for; unset, as a file. */
  as?: OpenOptions['as'];
  /** The person's own pick, rendered or its source, in the view it was made in. */
  picked?: boolean;
  /** Its file is shown as it is on disk, whatever the view (`OpenOptions.onDisk`). */
  onDisk?: boolean;
}

export interface EditorGroup {
  tabs: string[];
  active: string | null;
  /** The tab the next preview open replaces (shown in italics), if any. */
  preview: string | null;
  /** By path; none for a tab restored since the start. */
  states?: Readonly<Record<string, TabState>>;
}

export interface EditorLayout {
  groups: EditorGroup[];
  /** The last focused group: the one keyboard and a plain "open" act on.
   *  Clicking or focusing into a group, activating a tab and opening a file
   *  all move it. */
  focused: GroupIndex;
}

const EMPTY_GROUP: EditorGroup = { tabs: [], active: null, preview: null };

export const EMPTY_LAYOUT: EditorLayout = { groups: [EMPTY_GROUP], focused: 0 };

const MAX_GROUPS = 2;

function withGroup(layout: EditorLayout, index: number, group: EditorGroup): EditorGroup[] {
  return layout.groups.map((g, i) => (i === index ? group : g));
}

/** `group` with `path`'s state set, or dropped, and none of a tab it no longer has. */
function withState(group: EditorGroup, path: string, state: TabState | null): EditorGroup {
  const kept = Object.entries(group.states ?? {}).filter(
    ([p]) => p !== path && group.tabs.includes(p),
  );
  if (state) kept.push([path, state]);
  return { ...group, states: kept.length > 0 ? Object.fromEntries(kept) : undefined };
}

/** Show `path`'s tab in `group` rendered, or in its source: the person's own pick. */
export function renderTab(
  layout: EditorLayout,
  group: GroupIndex,
  path: string,
  rendered: boolean,
): EditorLayout {
  const g = layout.groups[group];
  if (!g?.tabs.includes(path)) return layout;
  const state = { ...g.states?.[path], picked: rendered };
  return { ...layout, groups: withGroup(layout, group, withState(g, path, state)) };
}

/** What a tab's state is once another view is picked: a pick was made on what the last one showed,
 *  and what was shown over it from the disk is shown in the new one. */
export function followedState(state: TabState): TabState {
  const { picked, onDisk } = state;
  return picked === undefined && !onDisk
    ? state
    : { ...state, picked: undefined, onDisk: undefined };
}

/** Every tab's state as another view is picked (`followedState`). */
export function followView(layout: EditorLayout): EditorLayout {
  const groups = layout.groups.map((g) =>
    Object.entries(g.states ?? {}).reduce((next, [path, state]) => {
      const followed = followedState(state);
      return followed === state ? next : withState(next, path, followed);
    }, g),
  );
  return groups.every((g, i) => g === layout.groups[i]) ? layout : { ...layout, groups };
}

/** Open `path` in a group and make it active: the focused group, or with
 *  `toSide` the other one (split first if there is only one). A file already
 *  open in that group is activated, not opened twice (and kept, unless this
 *  open is a preview too); a new tab goes right of the active one, or with
 *  `preview` replaces the group's preview tab. With `background` the tab is
 *  only added (the group keeps its active file, unless it had none). `state`
 *  is the tab's from then on: a new one, unless the open brings a tab's along. */
export function openTab(
  layout: EditorLayout,
  path: string,
  opts: OpenOptions = {},
  state: TabState = { as: opts.as, onDisk: opts.onDisk },
): EditorLayout {
  if (opts.background) {
    const group = layout.groups[layout.focused]!;
    if (group.tabs.includes(path)) return layout;
    const tabs = [...group.tabs, path];
    return {
      ...layout,
      groups: withGroup(
        layout,
        layout.focused,
        withState({ ...group, tabs, active: group.active ?? path }, path, state),
      ),
    };
  }
  let groups = layout.groups;
  let target: GroupIndex = layout.focused;
  if (opts.toSide) {
    if (groups.length < MAX_GROUPS) groups = [...groups, EMPTY_GROUP];
    target = layout.focused === 0 ? 1 : 0;
  }
  const next = { ...layout, groups, focused: target };
  const group = groups[target]!;
  const opened = (tabs: string[], preview: string | null): EditorLayout => ({
    ...next,
    groups: withGroup(
      next,
      target,
      withState({ ...group, tabs, active: path, preview }, path, state),
    ),
  });
  if (group.tabs.includes(path)) {
    const preview = group.preview === path && !opts.preview ? null : group.preview;
    return opened(group.tabs, preview);
  }
  if (opts.preview && group.preview) {
    return opened(
      group.tabs.map((t) => (t === group.preview ? path : t)),
      path,
    );
  }
  const at = group.active ? group.tabs.indexOf(group.active) + 1 : group.tabs.length;
  return opened(
    [...group.tabs.slice(0, at), path, ...group.tabs.slice(at)],
    opts.preview ? path : group.preview,
  );
}

/** The focused group shows `path`, as its preview. */
export function showsPreview(layout: EditorLayout, path: string): boolean {
  const g = layout.groups[layout.focused];
  return g?.preview === path && g.active === path;
}

/** Keep `path`'s tab in `group` open: it stops being the preview. */
export function pinTab(layout: EditorLayout, group: GroupIndex, path: string): EditorLayout {
  const g = layout.groups[group];
  if (!g || g.preview !== path) return layout;
  return { ...layout, groups: withGroup(layout, group, { ...g, preview: null }) };
}

/** Show `path`'s tab in `group` and focus that group. */
export function activateTab(layout: EditorLayout, group: GroupIndex, path: string): EditorLayout {
  const g = layout.groups[group];
  if (!g || !g.tabs.includes(path)) return layout;
  return { ...layout, groups: withGroup(layout, group, { ...g, active: path }), focused: group };
}

/** Close `path`'s tab in `group`. Its right neighbour (else left) becomes
 *  active; a second group left empty goes, collapsing the split. */
export function closeTab(layout: EditorLayout, group: GroupIndex, path: string): EditorLayout {
  const g = layout.groups[group];
  if (!g) return layout;
  const i = g.tabs.indexOf(path);
  if (i < 0) return layout;
  const tabs = g.tabs.filter((t) => t !== path);
  const active = g.active === path ? (tabs[i] ?? tabs[i - 1] ?? null) : g.active;
  if (tabs.length === 0 && layout.groups.length > 1) {
    return { groups: layout.groups.filter((_, j) => j !== group), focused: 0 };
  }
  const preview = g.preview === path ? null : g.preview;
  const left = withState({ ...g, tabs, active, preview }, path, null);
  return { ...layout, groups: withGroup(layout, group, left) };
}

/** Which of a group's tabs a "Close …" command takes, relative to `path`. */
export type CloseScope = 'others' | 'right' | 'all';

/** The tabs (a group's, in order) that `scope` closes, relative to `path`. */
export function tabsInScope(tabs: string[], path: string, scope: CloseScope): string[] {
  const i = tabs.indexOf(path);
  if (i < 0) return [];
  if (scope === 'all') return tabs;
  if (scope === 'right') return tabs.slice(i + 1);
  return tabs.filter((t) => t !== path);
}

/** Close `paths` in `group`, as `closeTab` would one by one. The group only
 *  collapses once its last tab goes, so the index stays valid throughout. */
export function closeTabs(layout: EditorLayout, group: GroupIndex, paths: string[]): EditorLayout {
  return paths.reduce((l, p) => closeTab(l, group, p), layout);
}

/** Close every tab `keep` turns down (told whether it is its group's
 *  preview, and its state), as `closeTab` would one by one. */
export function retainTabs(
  layout: EditorLayout,
  keep: (path: string, preview: boolean, state: TabState | undefined) => boolean,
): EditorLayout {
  let next = layout;
  // From the last group, so closing one that empties doesn't shift the rest.
  for (let gi = layout.groups.length - 1; gi >= 0; gi--) {
    const g = layout.groups[gi]!;
    for (const path of g.tabs) {
      if (!keep(path, g.preview === path, g.states?.[path]))
        next = closeTab(next, gi as GroupIndex, path);
    }
  }
  return next;
}

/** Open `path` again in `group`, which it was closed from, with the state it had; in a split again
 *  if that group has gone. */
export function reopenTab(
  layout: EditorLayout,
  group: GroupIndex,
  path: string,
  state?: TabState,
): EditorLayout {
  if (!layout.groups[group]) return openTab(layout, path, { toSide: true }, state);
  return openTab(focusGroup(layout, group), path, {}, state);
}

/** Show the focused group's file, as it is shown there, in the other group too (split off first). */
export function splitTab(layout: EditorLayout): EditorLayout {
  const path = activePath(layout);
  if (!path) return layout;
  return openTab(layout, path, { toSide: true }, activeState(layout));
}

export function focusGroup(layout: EditorLayout, group: GroupIndex): EditorLayout {
  if (!layout.groups[group] || layout.focused === group) return layout;
  return { ...layout, focused: group };
}

/** The focused group's active file. */
export function activePath(layout: EditorLayout): string | null {
  return layout.groups[layout.focused]?.active ?? null;
}

/** The state of the focused group's active file. */
export function activeState(layout: EditorLayout): TabState | undefined {
  const g = layout.groups[layout.focused];
  return g?.active ? g.states?.[g.active] : undefined;
}

/** Every open file, once. */
export function openPaths(layout: EditorLayout): string[] {
  return [...new Set(layout.groups.flatMap((g) => g.tabs))];
}

/** A stored layout, validated; null when it isn't one. */
export function parseLayout(raw: string | null): EditorLayout | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const o = value as { groups?: unknown; focused?: unknown };
  if (!Array.isArray(o.groups) || o.groups.length === 0 || o.groups.length > MAX_GROUPS) {
    return null;
  }
  const groups: EditorGroup[] = [];
  for (const raw of o.groups as unknown[]) {
    const g = raw as { tabs?: unknown; active?: unknown; preview?: unknown };
    if (!g || !Array.isArray(g.tabs)) return null;
    const tabs = [...new Set(g.tabs.filter((t): t is string => typeof t === 'string' && !!t))];
    const active = typeof g.active === 'string' && tabs.includes(g.active) ? g.active : null;
    const preview = typeof g.preview === 'string' && tabs.includes(g.preview) ? g.preview : null;
    groups.push({ tabs, active: active ?? tabs[0] ?? null, preview });
  }
  // An empty group is a split nothing is open in: drop it (keeping one).
  const nonEmpty = groups.filter((g) => g.tabs.length > 0);
  const kept = nonEmpty.length > 0 ? nonEmpty : [EMPTY_GROUP];
  const focused: GroupIndex = o.focused === 1 && kept.length > 1 ? 1 : 0;
  return { groups: kept, focused };
}

export function serializeLayout(layout: EditorLayout): string {
  const groups = layout.groups.map(({ tabs, active, preview }) => ({ tabs, active, preview }));
  return JSON.stringify({ ...layout, groups });
}

import {
  LEFT_SIDEBAR_DEFAULT_PCT,
  LEFT_SIDEBAR_MIN_PX,
  loadSidebarWidth,
  saveSidebarWidth,
} from '@renderer/features/sidebar';
import { loadInspectorWidths, saveInspectorWidth } from '@renderer/features/inspector';
import { storage, type StorageKey } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import type { ShellState } from './shellModel';

/*
 * What the person asked of the shell, across runs: each sidebar open or on its
 * rail among the settings, the widths and whose the app sidebar's room is
 * under keys of their own.
 */

/** The part of the shell's state that is kept. */
export type KeptShell = Pick<ShellState, 'asked' | 'editorHasRoom'>;

const EDITOR_HAS_ROOM: StorageKey<boolean> = {
  name: 'dash:editor-has-room',
  decode: (raw) => raw === 'true',
  encode: String,
};

const record = (raw: string | null): Record<string, unknown> => {
  const saved: unknown = raw === null ? null : JSON.parse(raw);
  return saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
};

/** Which sidebars an earlier build's narrow window had put on their rails:
 *  the settings say collapsed, though the person had them open. */
const TAKEN: StorageKey<Record<string, unknown>> = {
  name: 'dash:shell-taken',
  decode: record,
  encode: JSON.stringify,
};

/** The panel library's layouts of the shell, with a task and without, from
 *  builds that kept no width of the app sidebar's own. */
const LIBRARY_LAYOUTS: readonly StorageKey<Record<string, unknown>>[] = [
  'react-resizable-panels:shell:sidebar:main:changes',
  'react-resizable-panels:shell:sidebar:main',
].map((name) => ({ name, decode: record, encode: JSON.stringify }));

/** The app sidebar's share in the first of those layouts that has it open. */
function libraryLeftPct(groupPx: number): number | null {
  for (const key of LIBRARY_LAYOUTS) {
    const { sidebar } = storage.get(key);
    if (typeof sidebar === 'number' && (sidebar / 100) * groupPx >= LEFT_SIDEBAR_MIN_PX - 1) {
      return sidebar;
    }
  }
  return null;
}

/** What the person asked for in an earlier run, in a shell `groupPx` wide now. */
export function loadShell(groupPx: number): KeptShell {
  const settings = useSettings.getState();
  const taken = storage.get(TAKEN);
  if (taken.left === true) settings.setSidebarCollapsed(false);
  if (taken.inspector === true) settings.setTaskSidebarCollapsed(false);
  storage.remove(TAKEN);
  let leftPct = loadSidebarWidth();
  if (leftPct === null) {
    leftPct = libraryLeftPct(groupPx);
    if (leftPct !== null) saveSidebarWidth(leftPct);
  }
  const { narrow, expanded } = loadInspectorWidths();
  const { sidebarCollapsed, taskSidebarCollapsed } = useSettings.getState();
  return {
    asked: {
      leftOpen: !sidebarCollapsed,
      leftPct,
      inspectorOpen: !taskSidebarCollapsed,
      narrowPct: narrow,
      expandedPct: expanded,
    },
    editorHasRoom: storage.get(EDITOR_HAS_ROOM),
  };
}

/** Keep what `next` changed of `was`. */
export function saveShell(
  { asked: next, editorHasRoom }: KeptShell,
  { asked: was, editorHasRoom: hadRoom }: KeptShell,
): void {
  if (editorHasRoom !== hadRoom) storage.set(EDITOR_HAS_ROOM, editorHasRoom);
  const settings = useSettings.getState();
  if (next.leftOpen !== was.leftOpen) settings.setSidebarCollapsed(!next.leftOpen);
  if (next.inspectorOpen !== was.inspectorOpen) {
    settings.setTaskSidebarCollapsed(!next.inspectorOpen);
  }
  if (next.leftPct !== was.leftPct) saveSidebarWidth(next.leftPct ?? LEFT_SIDEBAR_DEFAULT_PCT);
  if (next.narrowPct !== was.narrowPct) saveInspectorWidth('narrow', next.narrowPct);
  if (next.expandedPct !== was.expandedPct) saveInspectorWidth('expanded', next.expandedPct);
}

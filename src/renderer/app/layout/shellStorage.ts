import {
  LEFT_SIDEBAR_DEFAULT_PCT,
  LEFT_SIDEBAR_MIN_PX,
  loadSidebarWidth,
  saveSidebarWidth,
} from '@renderer/features/sidebar';
import { loadInspectorWidths, saveInspectorWidth } from '@renderer/features/inspector';
import { storage, type StorageKey } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { INSPECTOR_NARROW_MAX_PCT, type ShellState } from './shellModel';

/*
 * What the person asked of the shell, across runs: each sidebar open or on its
 * rail among the settings, the widths and whose the app sidebar's room is
 * under keys of their own.
 */

/** The part of the shell's state that is kept. */
export type KeptShell = Pick<ShellState, 'asked' | 'editorHasRoom'>;

const flag = (name: string): StorageKey<boolean> => ({
  name,
  decode: (raw) => raw === 'true',
  encode: String,
});

const EDITOR_HAS_ROOM = flag('dash:editor-has-room');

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

const libraryLayout = (panels: string): StorageKey<Record<string, unknown>> => ({
  name: `react-resizable-panels:shell:${panels}`,
  decode: record,
  encode: JSON.stringify,
});
/** The panel library's layouts of the shell, from builds that left a dragged
 *  width to it: with a task and without. */
const WITH_TASK = libraryLayout('sidebar:main:changes');
const WITHOUT_TASK = libraryLayout('sidebar:main');
/** Those layouts are taken over: a later run's widths are newer. */
const LIBRARY_READ = flag('dash:shell-library-read');

/** The app sidebar's share in the first of those layouts that has it open. */
function libraryLeftPct(groupPx: number): number | null {
  for (const key of [WITH_TASK, WITHOUT_TASK]) {
    const { sidebar } = storage.get(key);
    if (typeof sidebar === 'number' && (sidebar / 100) * groupPx >= LEFT_SIDEBAR_MIN_PX - 1) {
      return sidebar;
    }
  }
  return null;
}

/** The task sidebar's share there as a narrow column. On its rail it has none,
 *  which only the setting says: open in a wide window, its share can be under
 *  a rail's in a narrow one. Wider than one goes, it is beside an editor. */
function libraryNarrowPct(): number | null {
  if (useSettings.getState().taskSidebarCollapsed) return null;
  const { changes } = storage.get(WITH_TASK);
  return typeof changes === 'number' && changes <= INSPECTOR_NARROW_MAX_PCT ? changes : null;
}

/** Keep the widths only the panel library had, once. The app sidebar's own
 *  key was written with each drag, so it wins; the task sidebar's was not. */
function takeLibraryWidths(groupPx: number): void {
  if (storage.get(LIBRARY_READ)) return;
  const leftPct = loadSidebarWidth() === null ? libraryLeftPct(groupPx) : null;
  if (leftPct !== null) saveSidebarWidth(leftPct);
  const narrowPct = libraryNarrowPct();
  if (narrowPct !== null) saveInspectorWidth('narrow', narrowPct);
  storage.set(LIBRARY_READ, true);
}

/** What the person asked for in an earlier run, in a shell `groupPx` wide now. */
export function loadShell(groupPx: number): KeptShell {
  // Before the settings change: they say how that build last showed a sidebar.
  takeLibraryWidths(groupPx);
  const settings = useSettings.getState();
  const taken = storage.get(TAKEN);
  if (taken.left === true) settings.setSidebarCollapsed(false);
  if (taken.inspector === true) settings.setTaskSidebarCollapsed(false);
  storage.remove(TAKEN);
  const { narrow, expanded } = loadInspectorWidths();
  const { sidebarCollapsed, taskSidebarCollapsed } = useSettings.getState();
  // A loan ends with the run: no editor is open yet to have the room.
  const editorHasRoom = sidebarCollapsed && storage.get(EDITOR_HAS_ROOM);
  storage.set(EDITOR_HAS_ROOM, editorHasRoom);
  return {
    asked: {
      leftOpen: !sidebarCollapsed,
      leftPct: loadSidebarWidth(),
      inspectorOpen: !taskSidebarCollapsed,
      narrowPct: narrow,
      expandedPct: expanded,
    },
    editorHasRoom,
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

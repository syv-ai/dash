import { chord, type Chord } from '@shared/keyChord';
import { cycleStep, matchesChord, os, type Os } from '@renderer/lib';
import { TAB_CLOSE, TAB_NEXT, TAB_PREV, type PaneOptions } from '@renderer/state/keyboard';
import { focusEditor } from './binding/extensions/focusTarget';
import { closeEditorTabs, type TabCloser } from './closeTabs';
import { editorPaneId, groupHolder } from './paneIds';
import type { GroupIndex } from './tabs/editorLayout';
import type { EditorWorkspace } from './useEditorWorkspace';

/**
 * Monaco's own chords that are also Dash's defaults: the editor keeps them.
 * Delete line over Next task; on macOS previous match over Commit graph; on
 * Linux block comment over Stage all.
 */
const EDITOR_KEEPS: Readonly<Record<Os, readonly Chord[]>> = {
  darwin: [chord('Meta+Shift+k'), chord('Meta+Shift+g')],
  linux: [chord('Ctrl+Shift+k'), chord('Ctrl+Shift+a')],
  win32: [chord('Ctrl+Shift+k')],
};
const editorKeeps = (e: KeyboardEvent): boolean =>
  e.target instanceof Element &&
  e.target.closest('.monaco-editor') !== null &&
  EDITOR_KEEPS[os].some((c) => matchesChord(e, c));

/**
 * An editor group as a pane: Close tab closes its active tab, as its ✕ does,
 * and the tab steps go along its tabs, wrapping; focusing it puts the
 * keyboard in its file, where its cursor is.
 */
export function editorGroupPane(
  ws: TabCloser & Pick<EditorWorkspace, 'tabsKey' | 'activateTab'>,
  index: GroupIndex,
  onEmpty?: () => void,
): PaneOptions {
  const group = ws.layout.groups[index];
  const active = group?.active;
  const step = (by: 1 | -1) =>
    group && active && group.tabs.length > 1
      ? () => ws.activateTab(index, cycleStep(group.tabs, active, by)!)
      : undefined;
  return {
    id: editorPaneId(index),
    kind: 'editor',
    owns: editorKeeps,
    // With no file there is no editor to wait for: the pane's default takes focus.
    focus: () => (active ? focusEditor(groupHolder(ws.tabsKey, index)) : undefined),
    handlers: {
      [TAB_CLOSE]: active ? () => void closeEditorTabs(ws, index, [active], onEmpty) : undefined,
      [TAB_NEXT]: step(1),
      [TAB_PREV]: step(-1),
    },
  };
}

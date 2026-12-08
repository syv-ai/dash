import { chord, type Chord } from '@shared/keyChord';
import { matchesChord, os, type Os } from '@renderer/lib';
import { TAB_CLOSE, type PaneOptions } from '@renderer/state/keyboard';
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
 * An editor group as a pane: Close tab closes its active tab, as its ✕ does;
 * focusing it puts the keyboard in its file, where its cursor is.
 */
export function editorGroupPane(
  ws: TabCloser & Pick<EditorWorkspace, 'tabsKey'>,
  index: GroupIndex,
  onEmpty?: () => void,
): PaneOptions {
  const active = ws.layout.groups[index]?.active;
  return {
    id: editorPaneId(index),
    kind: 'editor',
    owns: editorKeeps,
    focus: () => focusEditor(groupHolder(ws.tabsKey, index)),
    handlers: {
      [TAB_CLOSE]: active ? () => void closeEditorTabs(ws, index, [active], onEmpty) : undefined,
    },
  };
}

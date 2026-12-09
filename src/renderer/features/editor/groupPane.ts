import { cycleStep, matchesChord } from '@renderer/lib';
import { TAB_CLOSE, TAB_NEXT, TAB_PREV, type PaneOptions } from '@renderer/state/keyboard';
import { editorShowsWidget, focusEditor } from './binding/extensions/focusTarget';
import { editorKeptKeys } from './keptKeys';
import { closeEditorTabs, type TabCloser } from './closeTabs';
import { editorPaneId, groupHolder } from './paneIds';
import type { GroupIndex } from './tabs/editorLayout';
import type { EditorWorkspace } from './useEditorWorkspace';

/** Monaco's own chords, and Escape while it has something open over the text (a hover, suggest, find). */
const editorKeeps =
  (holder: string) =>
  (e: KeyboardEvent): boolean =>
    e.target instanceof Element &&
    e.target.closest('.monaco-editor') !== null &&
    (editorKeptKeys().some((k) => matchesChord(e, k.chord)) ||
      (e.key === 'Escape' && editorShowsWidget(holder)));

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
  const holder = groupHolder(ws.tabsKey, index);
  const step = (by: 1 | -1) =>
    group && active && group.tabs.length > 1
      ? () => ws.activateTab(index, cycleStep(group.tabs, active, by)!)
      : undefined;
  return {
    id: editorPaneId(index),
    kind: 'editor',
    owns: editorKeeps(holder),
    // With no file there is no editor to wait for: the pane's default takes focus.
    focus: () => (active ? focusEditor(holder) : undefined),
    handlers: {
      [TAB_CLOSE]: active ? () => void closeEditorTabs(ws, index, [active], onEmpty) : undefined,
      [TAB_NEXT]: step(1),
      [TAB_PREV]: step(-1),
    },
  };
}

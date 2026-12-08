import { Fragment, useCallback, useRef, type CSSProperties, type ReactNode } from 'react';
import { FileText } from 'lucide-react';
import type { ITheme as XtermTheme } from '@xterm/xterm';
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  EmptyState,
} from '@renderer/ui/primitives';
import { folderSheet } from '@renderer/ui/blocks';
import { useWheelTabSwitch, type ScrollProbe } from '@renderer/ui/hooks';
import { chord, type Chord } from '@shared/keyChord';
import { cn, matchesChord, os, type Os } from '@renderer/lib';
import { useEditorTabs } from './editorTabsStore';
import type { TextRange } from '@renderer/lib';
import { TAB_CLOSE, chordsOf, usePane } from '@renderer/state/keyboard';
import { EditorPane } from './EditorPane';
import { EditorTabStrip } from './EditorTabStrip';
import type { EditorWorkspace } from './useEditorWorkspace';
import type { GroupIndex } from './tabs/editorLayout';
import { isDirty, workingUri } from './models';
import { TreeToggle } from './TreeToggle';
import { absolutePath, isOutsideWorktree } from '@renderer/features/files';
import { WORKING_VIEW } from './types';
import { LspStatusIndicator } from './LspStatusIndicator';
import { NO_LAYERS, type EditorLayers } from './paneLayers';
import { confirm, storage } from '@renderer/platform';

interface Props {
  ws: EditorWorkspace;
  terminalTheme: XtermTheme;
  isDark: boolean;
  /** The host's editor-wide actions (closing the editor), at the editor's
   *  top-right corner. */
  actions?: ReactNode;
  /** Its last tab was closed: an editor with nothing open has nothing to
   *  show, so the host closes it. */
  onEmpty?: () => void;
  /** What is drawn on the files besides their code: notes and comments, a
   *  PR's threads (see `paneLayers`). The same object for the editor's life. */
  layers?: EditorLayers;
  /** Show a commit blame names in the host's history. */
  onOpenCommit?: (shortSha: string) => void;
  /** Jump to a comment in its own view (scope): the host decides what showing that view takes. */
  onNavigateToComment: (scope: string, filePath: string, commentId: string) => void;
}

/**
 * The editor's groups: one, or two side by side, each a tab strip over its
 * sheet. Each pane keeps one Monaco widget and swaps models as tabs change;
 * files in a tab stay loaded until their last tab closes (`workspace.ts`).
 */
export function EditorGroups({
  ws,
  terminalTheme,
  isDark,
  actions,
  onEmpty,
  layers = NO_LAYERS,
  onOpenCommit,
  onNavigateToComment,
}: Props) {
  const { layout, tabsKey, cwd } = ws;
  // A tab naming a folder (from before it was one): close it and show the
  // folder in the tree instead.
  const { closeTab: wsCloseTab } = ws;
  const showFolder = useCallback(
    (group: GroupIndex, path: string) => {
      wsCloseTab(group, path);
      useEditorTabs.getState().requestExpandFolder(path);
    },
    [wsCloseTab],
  );

  // Closing a file's last tab drops its unsaved edits: ask first, once for
  // every such file among `paths`.
  const closeTabs = async (group: GroupIndex, paths: string[]) => {
    const other = layout.groups.find((_, i) => i !== group);
    const losing = paths.filter(
      (p) => !other?.tabs.includes(p) && isDirty(workingUri(absolutePath(cwd, p))),
    );
    if (losing.length > 0) {
      const discard = await confirm({
        message:
          losing.length === 1
            ? `Discard unsaved changes to ${losing[0]}?`
            : `Discard unsaved changes to ${losing.length} files?`,
        confirmLabel: 'Discard',
        destructive: true,
      });
      if (!discard) return;
    }
    ws.closeTabs(group, paths);
    const left = layout.groups.flatMap((g, i) =>
      i === group ? g.tabs.filter((p) => !paths.includes(p)) : g.tabs,
    );
    if (left.length === 0) onEmpty?.();
  };
  const closeTab = (group: GroupIndex, path: string) => closeTabs(group, [path]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented || !chordsOf(TAB_CLOSE).some((c) => matchesChord(e.nativeEvent, c)))
      return;
    const active = layout.groups[layout.focused]?.active;
    if (!active) return;
    e.preventDefault();
    e.stopPropagation();
    void closeTab(layout.focused, active);
  };

  const reveal = useEditorTabs((s) => (s.reveal?.key === tabsKey ? s.reveal : null));
  const shown = useEditorTabs((s) => s.shown[tabsKey] ?? null);
  const clearReveal = useCallback((n: number) => useEditorTabs.getState().clearReveal(n), []);
  const split = layout.groups.length > 1;
  const openAt = useCallback(
    (path: string, range: TextRange) => useEditorTabs.getState().openAt(tabsKey, path, range),
    [tabsKey],
  );
  const openPreview = useCallback(
    (path: string) => useEditorTabs.getState().open(tabsKey, path, { preview: true }),
    [tabsKey],
  );
  // What the layers keep for all the panes: a PR view's next/previous thread
  // or draft, which each pane's toolbar buttons and ⌥F9 drive.
  const { useGroups } = layers;
  const groupLayers = useGroups({
    view: ws.view,
    activeTaskId: ws.activeTaskId,
    projectId: ws.projectId,
    cwd: ws.cwd,
    layout,
    openAt,
    openPreview,
  });
  // Editor-wide, so once: the editor's top-right corner however it splits.
  // Language servers show here only when unwell. The list's toggle is last,
  // against the list column it folds.
  const editorActions = (
    <>
      {ws.git && <LspStatusIndicator worktree={cwd} />}
      {actions}
      <TreeToggle />
    </>
  );

  return (
    <div
      className="h-full min-h-0"
      style={{ '--sheet-bg': terminalTheme.background } as CSSProperties}
      onKeyDown={onKeyDown}
    >
      <ResizablePanelGroup
        orientation="horizontal"
        autoSaveId="editor-groups"
        storage={storage.byName}
        panelIds={split ? ['group-0', 'group-1'] : ['group-0']}
      >
        {layout.groups.map((group, i) => {
          const index = i as GroupIndex;
          const isLast = i === layout.groups.length - 1;
          const filePath = group.active;
          // A file outside the worktree opens plain: working view, no git or comments.
          const plain = !!filePath && isOutsideWorktree(filePath);
          // A file `dashctl show`n opens on the working tree, whatever the view.
          const show = shown && shown.path === filePath ? shown : null;
          const groupReveal =
            reveal && reveal.group === index && reveal.path === group.active
              ? { range: reveal.range, nonce: reveal.nonce }
              : null;
          return (
            <Fragment key={i}>
              {i > 0 && <ResizableHandle />}
              <ResizablePanel id={`group-${i}`} minSize="20%">
                <GroupColumn index={index} onFocusGroup={() => ws.focusGroup(index)}>
                  <EditorTabStrip
                    cwd={cwd}
                    tabs={group.tabs}
                    active={group.active}
                    preview={group.preview}
                    focused={!split || layout.focused === index}
                    onSelect={(path) => ws.activateTab(index, path)}
                    onClose={(paths) => void closeTabs(index, paths)}
                    onPin={(path) => ws.pinTab(index, path)}
                    trailing={isLast ? editorActions : null}
                  />
                  <div className={cn('flex min-h-0 flex-1 flex-col', folderSheet)}>
                    <GroupPane
                      active={group.active}
                      tabs={group.tabs}
                      onSelect={(path) => ws.activateTab(index, path)}
                    >
                      {filePath ? (
                        <EditorPane
                          paneId={`pane:${tabsKey}:${i}`}
                          group={index}
                          layers={layers}
                          groupLayers={groupLayers}
                          inWorktree={!plain}
                          onOpenCommit={onOpenCommit}
                          cwd={cwd}
                          git={ws.git && !plain}
                          filePath={filePath}
                          // A plain file (outside the worktree) shows as it is on disk.
                          view={plain || show ? WORKING_VIEW : ws.view}
                          show={show}
                          activeTaskId={plain ? null : ws.activeTaskId}
                          terminalTheme={terminalTheme}
                          isDark={isDark}
                          revealCommentId={ws.revealCommentId}
                          onNavigateToComment={onNavigateToComment}
                          onClearReveal={ws.clearRevealComment}
                          projectId={plain ? null : ws.projectId}
                          revealRange={groupReveal}
                          onRevealed={clearReveal}
                          onIsDirectory={showFolder}
                        />
                      ) : (
                        <EmptyState
                          icon={<FileText size={14} strokeWidth={1.8} />}
                          title="Open a file from the tree"
                        />
                      )}
                    </GroupPane>
                  </div>
                </GroupColumn>
              </ResizablePanel>
            </Fragment>
          );
        })}
      </ResizablePanelGroup>
    </div>
  );
}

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

/** One group's tab strip and sheet: an editor pane. */
function GroupColumn({
  index,
  onFocusGroup,
  children,
}: {
  index: GroupIndex;
  /** Clicking or tabbing into a group makes it the one "open" targets. */
  onFocusGroup: () => void;
  children: ReactNode;
}) {
  const pane = usePane({ id: `editor:${index}`, kind: 'editor', owns: editorKeeps });
  return (
    <div
      {...pane}
      // The second stack keeps the sheets' 8px gutter from the first.
      className={cn('flex h-full min-w-0 flex-col', index > 0 && 'pl-2')}
      onPointerDownCapture={onFocusGroup}
      onFocusCapture={onFocusGroup}
    >
      {children}
    </div>
  );
}

/**
 * Whether the Monaco editor `el` is (Monaco scrolls itself, not natively)
 * can still scroll along `dx`, read off its horizontal scrollbar: the
 * slider's place and size along the track (a slider the track's width is a
 * file with nothing to scroll).
 */
const monacoScrollsAlong: ScrollProbe = (el, dx) => {
  if (!el.classList.contains('monaco-editor')) return false;
  const track = el.querySelector<HTMLElement>(
    ':scope > .overflow-guard > .editor-scrollable > .scrollbar.horizontal',
  );
  const slider = track?.querySelector<HTMLElement>(':scope > .slider');
  if (!track || !slider) return false;
  const left = parseFloat(slider.style.left) || 0;
  const width = parseFloat(slider.style.width) || 0;
  return dx > 0 ? left + width < track.clientWidth - 0.5 : left > 0.5;
};

/**
 * A group's pane in its sheet. Switching tabs never moves it: a page of code
 * sliding sideways is dizzying, so the new file settles in place with
 * its fade. A sideways scroll steps tabs unless the file can scroll that way.
 */
function GroupPane({
  active,
  tabs,
  onSelect,
  children,
}: {
  active: string | null;
  tabs: string[];
  onSelect: (path: string) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useWheelTabSwitch(ref, tabs, active, onSelect, monacoScrollsAlong);
  return (
    <div ref={ref} className="flex min-h-0 flex-1 flex-col">
      {children}
    </div>
  );
}

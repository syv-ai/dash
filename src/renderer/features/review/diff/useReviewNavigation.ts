import { useCallback, useMemo, useRef } from 'react';
import type { editor as monacoEditor } from 'monaco-editor';
import { prScope } from '@shared/prScope';
import { FILE_LINE } from '@shared/diffComments';
import { useCommentsStore } from '@renderer/features/comments';
import { usePrReview } from '../prHooks';
import type { EditorLayout, GroupIndex, EditorView } from '@renderer/features/editor';
import type { TextRange } from '@renderer/lib';
import { nextStop } from '@renderer/features/files';
import { navStops } from '../outline';

export type NavDirection = 1 | -1;

type Monaco = typeof import('monaco-editor');

/** Lend group `group`'s editor to the navigation while it shows a PR view,
 *  so a step reads its cursor and moves it; `covered` while its file's rendered
 *  preview hides it. Returns the release. */
export type AttachReviewNav = (
  group: GroupIndex,
  editor: monacoEditor.IStandaloneCodeEditor,
  monaco: Monaco,
  covered: () => boolean,
) => () => void;

export interface ReviewNav {
  canStep: boolean;
  /** Step the focused group's editor to its next (1) or previous (-1) stop. */
  step: (dir: NavDirection) => void;
  /** Open a file of the PR in the focused group, as its preview (the toolbar's
   *  Next unviewed file). Stable across renders. */
  open: (path: string) => void;
  attach: AttachReviewNav;
}

/**
 * Next/previous thread or draft in a PR view: on in the open file from the
 * cursor, then across files in the Review outline's order. The editor
 * groups own it: the stops are worked out once here, each pane lends its
 * editor through `attach`, and the toolbar's buttons and the thread
 * commands (`review.nextThread`, ⌥F9) `step` the focused one.
 */
export function useReviewNavigation({
  view,
  taskId,
  projectId,
  cwd,
  layout,
  onOpenAt,
  onOpen,
}: {
  view: EditorView;
  taskId: string | null;
  /** The view's project and checkout: a PR's review is read per both. */
  projectId: string | null;
  cwd: string;
  layout: EditorLayout;
  /** Open a file in its source and reveal `range` once it shows. */
  onOpenAt: (path: string, range: TextRange) => void;
  /** Open a file as the focused group's preview. */
  onOpen: (path: string) => void;
}): ReviewNav {
  const review = usePrReview(
    view.kind === 'pr' && projectId ? { projectId, cwd, number: view.number } : null,
  );
  const byFile = useCommentsStore((s) => (taskId && s.taskId === taskId ? s.byFile : null));
  const stops = useMemo(() => {
    if (!review) return [];
    const scope = prScope(review.provider, review.number);
    const drafts = byFile
      ? Object.values(byFile)
          .flat()
          .filter((c) => c.viewScope === scope)
      : [];
    return navStops(review.threads, drafts);
  }, [review, byFile]);

  // The lent editors, and what stepping reads, as of the last render: a
  // command runs outside React.
  const panes = useRef(
    new Map<
      GroupIndex,
      { editor: monacoEditor.IStandaloneCodeEditor; monaco: Monaco; covered: () => boolean }
    >(),
  );
  const latest = useRef({ stops, layout, onOpenAt, onOpen });
  latest.current = { stops, layout, onOpenAt, onOpen };

  const go = useCallback((group: GroupIndex, dir: NavDirection) => {
    const pane = panes.current.get(group);
    const { stops, layout, onOpenAt } = latest.current;
    const filePath = layout.groups[group]?.active;
    if (!pane || !filePath) return;
    const line = pane.editor.getPosition()?.lineNumber ?? 0;
    const stop = nextStop(stops, { path: filePath, line }, dir);
    if (!stop) return;
    // A draft on the whole file stops at FILE_LINE: its bubble is above line 1,
    // so the cursor goes to line 1 and the file to its top.
    const onFile = stop.line === FILE_LINE;
    const toLine = Math.max(1, stop.line);
    const range = { startLineNumber: toLine, startColumn: 1, endLineNumber: toLine, endColumn: 1 };
    if (stop.path !== filePath || pane.covered()) {
      onOpenAt(stop.path, range);
      return;
    }
    if (onFile) pane.editor.setScrollTop(0, pane.monaco.editor.ScrollType.Smooth);
    else pane.editor.revealLineInCenter(toLine, pane.monaco.editor.ScrollType.Smooth);
    pane.editor.setSelection(range);
    pane.editor.focus();
  }, []);

  const attach = useCallback<AttachReviewNav>((group, editor, monaco, covered) => {
    const pane = { editor, monaco, covered };
    panes.current.set(group, pane);
    return () => {
      if (panes.current.get(group) === pane) panes.current.delete(group);
    };
  }, []);

  const step = useCallback((dir: NavDirection) => go(latest.current.layout.focused, dir), [go]);
  const open = useCallback((path: string) => latest.current.onOpen(path), []);
  return { canStep: stops.length > 0, step, open, attach };
}

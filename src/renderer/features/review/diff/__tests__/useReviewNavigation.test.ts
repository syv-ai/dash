// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PrReview } from '@shared/pr';
import {
  EditorController,
  type EditorView,
  type LayerContext,
  type PaneSurface,
} from '@renderer/features/editor';
import { FakeDiffEditor, fakeMonaco } from '@renderer/features/editor/__tests__/helpers/fakeEditor';

const REVIEW = {
  provider: 'github',
  number: 7,
  threads: [{ id: 't1', path: 'a.md', line: 5, startLine: null, side: 'RIGHT', resolved: false }],
} as unknown as PrReview;
vi.mock('../../prHooks', () => ({ usePrReview: () => REVIEW }));
vi.mock('@renderer/features/comments/browser', () => ({ createCommentsBinding: vi.fn() }));
vi.mock('@renderer/features/editor/browser', () => ({ browserPage: {} }));

import { lendToNav, type GroupLayers } from '../paneBinding';
import { useReviewNavigation } from '../useReviewNavigation';

const PR = { kind: 'pr', provider: 'github', number: 7, base: 'b1', head: 'h1' } as EditorView;

/** One pane on `a.md` in the PR's view, its editor lent to the steps. */
function pane() {
  const onOpenAt = vi.fn();
  const { result } = renderHook(() =>
    useReviewNavigation({
      view: PR,
      taskId: 't1',
      projectId: 'p1',
      cwd: '/wt',
      layout: { groups: [{ tabs: ['a.md'], active: 'a.md', preview: null }], focused: 0 },
      onOpenAt,
      onOpen: () => {},
    }),
  );
  const widget = new FakeDiffEditor();
  const controller = new EditorController<LayerContext<GroupLayers>>([lendToNav]);
  controller.bind(widget.asMonaco, fakeMonaco);
  const render = (previewing: boolean) =>
    controller.update({
      groups: result.current,
      pane: { group: 0, inWorktree: true, previewing } as PaneSurface,
    });
  render(false);
  return { step: () => result.current.step(1), render, widget, onOpenAt };
}

it('steps within the file on screen, and opens it in its source when its preview covers it', () => {
  const { step, render, widget, onOpenAt } = pane();
  step();
  expect(widget.modified.calls).toContainEqual(['revealLineInCenter', 5]);
  expect(onOpenAt).not.toHaveBeenCalled();

  render(true);
  step();
  expect(onOpenAt).toHaveBeenCalledWith('a.md', expect.objectContaining({ startLineNumber: 5 }));
});

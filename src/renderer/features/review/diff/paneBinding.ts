import { createCommentsBinding, type CommentsBinding } from '@renderer/features/comments/browser';
import { onPart, type LayerExtension, type PaneBound } from '@renderer/features/editor';
import { browserPage } from '@renderer/features/editor/browser';
import { createThreadZones, type ThreadZones } from './threadZones';
import type { ReviewNav } from './useReviewNavigation';

/** A PR view's next/previous thread or draft across the groups; null in any
 *  other view. */
export type GroupLayers = ReviewNav | null;

/** What the layers hold on one pane: its comments and its PR threads, each
 *  on the pane's Monaco widget. */
export interface ReviewPaneBound extends PaneBound<GroupLayers> {
  comments: CommentsBinding;
  threads: ThreadZones;
}

/**
 * The PR view's next/previous thread or draft, on a pane's widget: the pane
 * lends it to the groups' navigation (which binds ⌥F9 / ⇧⌥F9 on it) while
 * it shows a file of the PR. A file outside the worktree is in no PR.
 */
export const reviewKeys: LayerExtension<GroupLayers> = {
  attach(editor, first) {
    const lend = ({ pane, groups }: typeof first) =>
      groups && pane.inWorktree
        ? {
            attach: groups.attach,
            group: pane.group,
            release: groups.attach(pane.group, editor.modified, editor.monaco),
          }
        : null;
    let lent = lend(first);
    return {
      update(next) {
        const attach = next.groups && next.pane.inWorktree ? next.groups.attach : null;
        if (attach === (lent?.attach ?? null) && (!lent || lent.group === next.pane.group)) return;
        lent?.release();
        lent = lend(next);
      },
      dispose: () => lent?.release(),
    };
  },
};

/** Once per pane: the editor's layers in a task, bound to its widget. */
export function bindReviewPane(): ReviewPaneBound {
  const comments = createCommentsBinding(browserPage);
  const threads = createThreadZones(browserPage);
  return {
    comments,
    threads,
    extensions: [
      onPart(comments.extension, (ctx) => ctx.pane),
      onPart(threads.extension, (ctx) => ctx.pane),
      reviewKeys,
    ],
  };
}

import { createCommentsBinding, type CommentsBinding } from '@renderer/features/comments/browser';
import { NOTE_FILE, NOTE_HERE } from '@renderer/features/comments';
import {
  isZoneStop,
  onPart,
  zoneStopKeys,
  type LayerExtension,
  type PaneBound,
} from '@renderer/features/editor';
import { focus } from '@renderer/state/keyboard';
import { REVIEW_NEXT_THREAD, REVIEW_PREV_THREAD } from '../commands';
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
 * lends it to the groups' navigation (which steps its cursor) while
 * it shows a file of the PR. A file outside the worktree is in no PR.
 */
export const lendToNav: LayerExtension<GroupLayers> = {
  attach(editor, first) {
    let ctx = first;
    const covered = () => ctx.pane.previewing;
    const lend = ({ pane, groups }: typeof first) =>
      groups && pane.inWorktree
        ? {
            attach: groups.attach,
            group: pane.group,
            release: groups.attach(pane.group, editor.modified, editor.monaco, covered),
          }
        : null;
    let lent = lend(first);
    return {
      update(next) {
        ctx = next;
        const attach = next.groups && next.pane.inWorktree ? next.groups.attach : null;
        if (attach === (lent?.attach ?? null) && (!lent || lent.group === next.pane.group)) return;
        lent?.release();
        lent = lend(next);
      },
      dispose: () => lent?.release(),
    };
  },
};

/**
 * What the pane's code answers by key: ⌘. a note on the cursor's lines, Note
 * on this file a note on the whole file, and,
 * outside a PR view (whose toolbar steps threads and drafts together), ⌥F9
 * the next note. Offered on the code's own element, so the composer and the
 * toolbar keep theirs. On a bubble the arrows stopped on, ⌘. is its Enter
 * (its note's menu, a thread's fold), offered on the editor area around it.
 */
function paneKeys(comments: CommentsBinding): LayerExtension<GroupLayers> {
  return {
    attach(editor, first) {
      let ctx = first;
      const stop = focus.offer(editor.modified.getContainerDomNode(), () => {
        const steps = ctx.pane.view.kind !== 'pr';
        return {
          [NOTE_HERE]: comments.noteHere(),
          [NOTE_FILE]: comments.noteOnFile(),
          [REVIEW_NEXT_THREAD]: steps ? comments.noteStep(1) : undefined,
          [REVIEW_PREV_THREAD]: steps ? comments.noteStep(-1) : undefined,
        };
      });
      let area: HTMLElement | null = null;
      let withdraw = () => {};
      const offerOn = (next: HTMLElement | null) => {
        if (next === area) return;
        withdraw();
        area = next;
        withdraw = next
          ? focus.offer(next, (cursor) => ({
              [NOTE_HERE]: isZoneStop(cursor) ? () => cursor.click() : undefined,
            }))
          : () => {};
      };
      offerOn(first.pane.area);
      return {
        update(next) {
          ctx = next;
          offerOn(next.pane.area);
        },
        dispose() {
          stop();
          withdraw();
        },
      };
    },
  };
}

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
      lendToNav,
      paneKeys(comments),
      onPart(zoneStopKeys(), (ctx) => ctx.pane),
    ],
  };
}

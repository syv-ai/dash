import type { TreeNode } from '@renderer/lib';
import { isInlineThread } from './diff/prViewPolicy';
import { draftPlace, threadPlace, type ThreadItem } from './outline';

/** A thread's key in the Threads list: a posted thread's, or a draft's. */
export const threadKey = (item: ThreadItem): string =>
  item.kind === 'posted' ? `t:${item.thread.id}` : `d:${item.draft.id}`;

/**
 * The Threads list's rows as its keys see them: a posted thread's card folds
 * (`unfolded`: the keys of those open), and one on a line is also a place to
 * show; typing finds a thread by the file it is on.
 */
export const threadNodes = (
  items: readonly ThreadItem[],
  unfolded: ReadonlySet<string>,
): TreeNode[] =>
  items.map((item) => {
    const key = threadKey(item);
    if (item.kind === 'draft')
      return { key, depth: 0, focusable: true, label: draftPlace(item.draft).name };
    return {
      key,
      depth: 0,
      focusable: true,
      open: unfolded.has(key),
      showable: isInlineThread(item.thread),
      label: threadPlace(item.thread).name,
    };
  });

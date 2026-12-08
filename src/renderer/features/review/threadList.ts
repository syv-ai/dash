import type { TreeNode } from '@renderer/lib';
import { draftPlace, threadPlace, type ThreadItem } from './outline';

/** A thread's key in the Threads list: a posted thread's, or a draft's. */
export const threadKey = (item: ThreadItem): string =>
  item.kind === 'posted' ? `t:${item.thread.id}` : `d:${item.draft.id}`;

/** The Threads list's rows as its keys see them: typing finds a thread by the file it is on. */
export const threadNodes = (items: readonly ThreadItem[]): TreeNode[] =>
  items.map((item) => ({
    key: threadKey(item),
    depth: 0,
    focusable: true,
    label: item.kind === 'posted' ? threadPlace(item.thread).name : draftPlace(item.draft).name,
  }));

import { describe, expect, it } from 'vitest';
import type { PrReviewThread } from '@shared/pr';
import { treeKey } from '@renderer/lib';
import type { ThreadItem } from '../outline';
import { threadNodes } from '../threadList';

/*
 * Threads under the list grammar: each thread a row, Space showing it where
 * it sits, Enter going there, Right and Left unfolding and folding its card,
 * typing finding it by its file.
 */

const posted = (id: string, path: string, line: number | null = 3): ThreadItem => ({
  kind: 'posted',
  thread: {
    id,
    path,
    line,
    side: 'RIGHT',
    resolved: false,
    comments: [],
  } as unknown as PrReviewThread,
  replies: [],
});

describe('the Threads list', () => {
  const items = [
    posted('1', 'src/app.ts'),
    posted('2', 'src/util.ts'),
    posted('3', 'README.md', null),
  ];
  const nodes = threadNodes(items, new Set());

  it('Space shows a thread on a line, Enter opens it', () => {
    expect(nodes.map((n) => n.key)).toEqual(['t:1', 't:2', 't:3']);
    expect(treeKey(nodes, 0, ' ')).toEqual({ show: 0 });
    expect(treeKey(nodes, 0, 'Enter')).toEqual({ open: 0 });
  });

  it('Right unfolds a thread’s card and Left folds it, as on every list', () => {
    expect(treeKey(nodes, 0, 'ArrowRight')).toEqual({ toggle: 0 });
    const unfolded = threadNodes(items, new Set(['t:1']));
    expect(treeKey(unfolded, 0, 'ArrowLeft')).toEqual({ toggle: 0 });
    expect(treeKey(unfolded, 0, ' ')).toEqual({ show: 0 });
  });

  it('a thread with no line has nowhere to show: Space and Enter fold it too', () => {
    expect(treeKey(nodes, 2, ' ')).toEqual({ toggle: 2 });
    expect(treeKey(nodes, 2, 'Enter')).toEqual({ toggle: 2 });
  });

  it('typing finds a thread by its file', () => {
    expect(treeKey(nodes, 0, 'u', 'u')).toEqual({ focus: 1 });
  });
});

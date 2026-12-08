import { describe, expect, it } from 'vitest';
import type { PrReviewThread } from '@shared/pr';
import { treeKey } from '@renderer/lib';
import type { ThreadItem } from '../outline';
import { threadNodes } from '../threadList';

/*
 * Threads under the list grammar: each thread a row, Space showing it where
 * it sits, Enter going there, typing finding it by its file.
 */

const posted = (id: string, path: string): ThreadItem => ({
  kind: 'posted',
  thread: { id, path, line: 3, resolved: false, comments: [] } as unknown as PrReviewThread,
  replies: [],
});

describe('the Threads list', () => {
  const nodes = threadNodes([posted('1', 'src/app.ts'), posted('2', 'src/util.ts')]);

  it('Space shows a thread, Enter opens it', () => {
    expect(nodes.map((n) => n.key)).toEqual(['t:1', 't:2']);
    expect(treeKey(nodes, 0, ' ')).toEqual({ show: 0 });
    expect(treeKey(nodes, 0, 'Enter')).toEqual({ open: 0 });
  });

  it('typing finds a thread by its file', () => {
    expect(treeKey(nodes, 0, 'u', 'u')).toEqual({ focus: 1 });
  });
});

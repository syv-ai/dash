import { describe, expect, it, vi } from 'vitest';
import type { FileChange } from '@shared/git';
import { LIST_ACT } from '@renderer/state/keyboard';
import { buildTree, flattenTree } from '../model';
import { rowActHandlers, viewedAct } from '../rowAct';

/*
 * Review mode's ⌘↵ (`list.act`) on its Files: the row under the pane's
 * cursor turns its viewed mark, as its hover action does.
 */

const change: FileChange = {
  path: 'src/app.ts',
  status: 'modified',
  staged: false,
  additions: 1,
  deletions: 0,
};
const tree = buildTree([change], { paths: ['README.md', 'src/app.ts'], dirs: [] });
const rows = flattenTree([{ id: 'files', tree }], {
  open: new Map(),
  listings: new Map(),
  selected: null,
});
const cursorOn = (key: string) =>
  ({ closest: () => ({ dataset: { key } }) }) as unknown as HTMLElement;

describe('review’s ⌘↵', () => {
  it('marks the changed file under the cursor viewed, and a viewed one not', () => {
    const onToggle = vi.fn();
    const unviewed = rowActHandlers(rows, viewedAct({ paths: new Set(), onToggle }));
    unviewed(cursorOn('files:f:src/app.ts'))[LIST_ACT]!();
    const viewed = rowActHandlers(rows, viewedAct({ paths: new Set(['src/app.ts']), onToggle }));
    viewed(cursorOn('files:f:src/app.ts'))[LIST_ACT]!();
    expect(onToggle.mock.calls).toEqual([
      ['src/app.ts', true],
      ['src/app.ts', false],
    ]);
  });

  it('does nothing on a file the PR did not change, or on a folder', () => {
    const answer = rowActHandlers(rows, viewedAct({ paths: new Set(), onToggle: vi.fn() }));
    expect(answer(cursorOn('files:f:README.md'))[LIST_ACT]).toBeUndefined();
    expect(answer(cursorOn('files:d:src'))[LIST_ACT]).toBeUndefined();
  });
});

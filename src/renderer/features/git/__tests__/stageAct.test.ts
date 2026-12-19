import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import type { FileChange } from '@shared/git';

/*
 * ⌘↵ on Files' rows (`list.act`): the tree answers for the row under the
 * pane's cursor with Files' stage act, as its Stage button would. That the
 * pane hands the command to the tree is the keyboard store's
 * (`state/keyboard/__tests__/focus.test.ts`).
 */

const h = vi.hoisted(() => ({
  api: { 'git:index': vi.fn(() => Promise.resolve({ success: true, data: undefined })) },
  refresh: vi.fn(() => Promise.resolve()),
}));
vi.mock('@renderer/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@renderer/platform')>()),
  ipc: () => withChannels(h.api),
}));
vi.mock('../gitStore', () => ({ gitStatus: { refresh: h.refresh } }));

const { LIST_ACT } = await import('@renderer/state/keyboard');
const { buildTree, flattenTree, rowActHandlers } = await import('@renderer/features/files');
const { changeSections } = await import('../changeSections');
const { stageAct } = await import('../stageAct');

const f = (path: string, staged = false): FileChange => ({
  path,
  status: 'modified',
  staged,
  additions: 1,
  deletions: 0,
});
const FILES = [f('src/app.ts'), f('src/util.ts', true)];
const STATE = { open: new Map(), listings: new Map(), selected: null };

/** The cursor on the row with `key`, or on a control inside it. */
const cursorOn = (key: string) =>
  ({ closest: () => ({ dataset: { key } }) }) as unknown as HTMLElement;

beforeEach(() => vi.clearAllMocks());

describe('Files’ ⌘↵', () => {
  it('stages the changed file under the cursor, and unstages a staged one', () => {
    const rows = flattenTree(changeSections(FILES), STATE);
    const answer = rowActHandlers(rows, stageAct('/wt', FILES));
    answer(cursorOn('unstaged:f:src/app.ts'))[LIST_ACT]!();
    answer(cursorOn('staged:f:src/util.ts'))[LIST_ACT]!();
    expect(h.api['git:index'].mock.calls).toEqual([
      [{ cwd: '/wt', op: 'stage', paths: ['src/app.ts'] }],
      [{ cwd: '/wt', op: 'unstage', paths: ['src/util.ts'] }],
    ]);
  });

  it('is inert on a row with nothing to stage', () => {
    const tree = buildTree(FILES, { paths: ['README.md', 'src/app.ts', 'src/util.ts'], dirs: [] });
    const rows = flattenTree([{ id: 'files', tree }], STATE);
    const answer = rowActHandlers(rows, stageAct('/wt', FILES));
    expect(answer(cursorOn('files:f:README.md'))[LIST_ACT]).toBeUndefined();
    expect(answer(cursorOn('nowhere'))[LIST_ACT]).toBeUndefined();
  });
});

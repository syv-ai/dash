import { describe, expect, it } from 'vitest';
import type { FileChange } from '@shared/git';
import type { CommitSummary } from '@renderer/features/editor';
import { treeKey } from '@renderer/lib';
import { historyNode, historyRows, pickCommit } from '../historyRows';

/*
 * History under the list grammar (`Tree`): a commit is a branch whose files
 * are its leaves, so the keys every list takes move over commits and the
 * selected one's files.
 */

const commit = (hash: string, subject: string): CommitSummary => ({
  hash,
  shortHash: hash,
  subject,
  body: '',
  authorName: 'a',
  authorDate: 0,
  additions: 1,
  deletions: 0,
});
const file = (path: string): FileChange => ({
  path,
  status: 'modified',
  staged: false,
  additions: 1,
  deletions: 0,
});
const COMMITS = [commit('c1', 'Fix the tree'), commit('c2', 'Add history')];
const rows = (activeHash: string | null, foldedHash: string | null = null) =>
  historyRows({
    pr: { title: 'The PR' },
    commits: COMMITS,
    activeHash,
    foldedHash,
    files: [file('src/app.ts')],
  });
const keyOn = (r: ReturnType<typeof rows>, index: number, key: string, typed?: string) =>
  treeKey(r.map(historyNode), index, key, typed);

describe('History’s rows', () => {
  it('list the PR, the commits, and the selected commit’s files under it while unfolded', () => {
    expect(rows('c1').map((r) => r.key)).toEqual(['pr', 'c:c1', 'f:c1:src/app.ts', 'c:c2']);
    expect(rows('c1', 'c1').map((r) => r.key)).toEqual(['pr', 'c:c1', 'c:c2']);
    expect(rows(null).map((r) => r.key)).toEqual(['pr', 'c:c1', 'c:c2']);
  });

  it('Space or → on a commit picks it, which selects another and unfolds it', () => {
    expect(keyOn(rows('c1'), 3, ' ')).toEqual({ toggle: 3 });
    expect(keyOn(rows('c1'), 3, 'ArrowRight')).toEqual({ toggle: 3 });
    expect(pickCommit('c2', 'c1', null)).toEqual({ select: true, foldedHash: null });
  });

  it('on the selected commit, picking folds its files and unfolds them again', () => {
    expect(pickCommit('c1', 'c1', null)).toEqual({ select: false, foldedHash: 'c1' });
    expect(pickCommit('c1', 'c1', 'c1')).toEqual({ select: false, foldedHash: null });
  });

  it('↓ → ↓ Enter walks into the selected commit and opens its file', () => {
    const r = rows('c1');
    expect(keyOn(r, 0, 'ArrowDown')).toEqual({ focus: 1 });
    expect(keyOn(r, 1, 'ArrowRight')).toEqual({ focus: 2 });
    expect(keyOn(r, 2, 'Enter')).toEqual({ open: 2 });
    expect(keyOn(r, 2, ' ')).toEqual({ show: 2 });
    expect(keyOn(r, 2, 'ArrowLeft')).toEqual({ focus: 1 });
  });

  it('typing finds a commit by its subject, a file by its name', () => {
    expect(keyOn(rows('c1'), 0, 'a', 'a')).toEqual({ focus: 2 });
    expect(keyOn(rows('c1'), 2, 'a', 'ad')).toEqual({ focus: 3 });
  });
});

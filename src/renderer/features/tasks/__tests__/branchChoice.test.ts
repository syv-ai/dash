import { describe, expect, it } from 'vitest';
import type { BranchInfo } from '@shared/git';
import { readPick, shownDefault, withPrBranches } from '../branchChoice';

const branch = (name: string, ref = name): BranchInfo =>
  ({ name, ref, shortHash: '', relativeDate: '', checkedOut: false }) as BranchInfo;

const main = branch('main');
const dev = branch('develop', 'origin/develop');
const pr7 = branch('pr/7');

describe('withPrBranches', () => {
  it('lists a PR head first', () => {
    expect(withPrBranches([pr7], [main, dev])).toEqual([pr7, main, dev]);
  });

  it('lists a PR head once when the fetched list has it', () => {
    const listed = branch('pr/7');
    expect(withPrBranches([pr7], [main, listed])).toEqual([main, listed]);
  });

  it('keeps a PR head when a later fetch does not list it', () => {
    const before = withPrBranches([pr7], [main]);
    const after = withPrBranches([pr7], [main, dev]);
    expect(before).toContain(pr7);
    expect(after).toEqual([pr7, main, dev]);
  });
});

describe('readPick', () => {
  it('reads a pick again from the fetched list, for its ahead/behind', () => {
    const fetched: BranchInfo = { ...dev, upstream: { ahead: 0, behind: 2 } };
    expect(readPick(dev, [main, fetched], [])).toBe(fetched);
  });

  it('has none once the fetch pruned the pick', () => {
    expect(readPick(dev, [main], [])).toBeNull();
  });

  it('keeps a picked PR head, which the listing never has', () => {
    expect(readPick(pr7, [main], [pr7])).toBe(pr7);
  });

  it('has none without a pick', () => {
    expect(readPick(null, [main], [])).toBeNull();
  });
});

describe('shownDefault', () => {
  const pushed = branch('just-pushed', 'origin/just-pushed');

  it('keeps the default first shown when a fetch lists a newer branch first', () => {
    expect(shownDefault([pushed, main], 'main')).toBe(main);
  });

  it('falls back to the default when the one first shown is gone', () => {
    expect(shownDefault([dev], 'main')).toBe(dev);
  });

  it("starts on the project's default branch, not the newest listed", () => {
    expect(shownDefault([pushed, main], null, 'main')).toBe(main);
  });

  it('is the first listed with no default shown yet and no base', () => {
    expect(shownDefault([pushed, main], null)).toBe(pushed);
  });
});

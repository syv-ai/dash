import { describe, expect, it } from 'vitest';
import type { BranchInfo } from '@shared/types';
import { defaultBranch, resolveBranch, withPrBranches } from '../branchChoice';

const branch = (name: string, ref = name): BranchInfo =>
  ({ name, ref, shortHash: '', relativeDate: '', checkedOut: false }) as BranchInfo;

const main = branch('main');
const dev = branch('develop', 'origin/develop');
const pr7 = branch('pr/7');

describe('defaultBranch', () => {
  it("starts on the project's base branch, matched by name", () => {
    expect(defaultBranch([main, dev], 'develop')).toBe(dev);
  });

  it("starts on the project's base branch, matched by ref", () => {
    expect(defaultBranch([main, dev], 'origin/develop')).toBe(dev);
  });

  it('starts on the first branch without a base, or when the base is not listed', () => {
    expect(defaultBranch([main, dev])).toBe(main);
    expect(defaultBranch([main, dev], 'gone')).toBe(main);
  });

  it('has none for an empty list', () => {
    expect(defaultBranch([], 'main')).toBeNull();
  });
});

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

describe('resolveBranch', () => {
  const pushed = branch('just-pushed', 'origin/just-pushed');
  const none = { prBranches: [], pick: null, shownDefaultRef: null };

  it('keeps the default first shown when a fetch lists a newer branch first', () => {
    expect(resolveBranch({ ...none, listed: [pushed, main], shownDefaultRef: 'main' })).toBe(main);
  });

  it('falls back to the default when the one first shown is gone', () => {
    expect(resolveBranch({ ...none, listed: [dev], shownDefaultRef: 'main' })).toBe(dev);
  });

  it("starts on the project's base branch", () => {
    expect(resolveBranch({ ...none, listed: [main, dev], baseRef: 'develop' })).toBe(dev);
  });

  it('reads a pick again from the fetched list, for its ahead/behind', () => {
    const fetched: BranchInfo = { ...dev, upstream: { ahead: 0, behind: 2 } };
    expect(resolveBranch({ ...none, listed: [main, fetched], pick: dev })).toBe(fetched);
  });

  it('drops a pick the fetch pruned, back to the default', () => {
    expect(resolveBranch({ ...none, listed: [main], pick: dev, shownDefaultRef: 'main' })).toBe(
      main,
    );
  });

  it('keeps a picked PR head, which the listing never has', () => {
    expect(resolveBranch({ ...none, listed: [main], prBranches: [pr7], pick: pr7 })).toBe(pr7);
  });
});

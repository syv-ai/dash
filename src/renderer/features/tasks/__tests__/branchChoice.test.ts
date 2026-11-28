import { describe, expect, it } from 'vitest';
import type { BranchInfo } from '@shared/types';
import { defaultBranch, withPrBranches } from '../branchChoice';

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

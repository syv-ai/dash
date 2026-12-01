import { describe, expect, it } from 'vitest';
import type { BranchInfo } from '../types';
import { defaultBranch } from '../newTaskBranch';

const branch = (name: string, ref = name): BranchInfo =>
  ({ name, ref, shortHash: '', relativeDate: '', checkedOut: false }) as BranchInfo;

const main = branch('main');
const dev = branch('develop', 'origin/develop');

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

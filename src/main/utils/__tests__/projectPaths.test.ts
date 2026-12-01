import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { resolveFrom } from '../projectPaths';

describe('resolveFrom', () => {
  it('expands ~ by either separator, and resolves the rest against cwd', () => {
    expect(resolveFrom('/x', '~')).toBe(path.resolve(os.homedir()));
    expect(resolveFrom('/x', '~/a')).toBe(path.join(os.homedir(), 'a'));
    expect(resolveFrom('/x', '~\\a')).toBe(path.join(os.homedir(), 'a'));
    expect(resolveFrom('/x', 'a')).toBe(path.resolve('/x', 'a'));
  });
});

import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { resolveFrom } from '../projectPaths';

describe('resolveFrom', () => {
  it('expands ~, by either separator on Windows, and resolves the rest against cwd', () => {
    expect(resolveFrom('/x', '~', false)).toBe(path.resolve(os.homedir()));
    expect(resolveFrom('/x', '~/a', false)).toBe(path.join(os.homedir(), 'a'));
    expect(resolveFrom('/x', '~\\a', true)).toBe(path.join(os.homedir(), 'a'));
    // A POSIX name may start with `~\`.
    expect(resolveFrom('/x', '~\\a', false)).toBe(path.resolve('/x', '~\\a'));
    expect(resolveFrom('/x', 'a')).toBe(path.resolve('/x', 'a'));
  });
});

import { describe, expect, it } from 'vitest';
import { rankFiles } from '../rankFiles';

describe('rankFiles', () => {
  it('ranks a basename prefix first, shorter paths first, and leaves out what does not match', () => {
    expect(rankFiles(['src/a/index.ts', 'README.md', 'src/readme.txt'], 'read', 50)).toEqual([
      'README.md',
      'src/readme.txt',
    ]);
  });

  it('puts a basename prefix before a basename substring before a path substring', () => {
    expect(rankFiles(['ab/x.ts', 'src/xab.ts', 'src/ab.ts'], 'ab', 50)).toEqual([
      'src/ab.ts',
      'src/xab.ts',
      'ab/x.ts',
    ]);
  });

  it('returns the first `limit` paths for an empty query', () => {
    expect(rankFiles(['c', 'a', 'b'], '  ', 2)).toEqual(['c', 'a']);
  });

  it('ranks 50 000 paths in under 50 ms and returns 50', () => {
    const paths = Array.from({ length: 50_000 }, (_, i) => `src/dir${i % 97}/file${i}.ts`);
    const start = performance.now();
    const ranked = rankFiles(paths, 'file1', 50);
    expect(performance.now() - start).toBeLessThan(50);
    expect(ranked).toHaveLength(50);
  });
});

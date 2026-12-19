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

  // Timed against a plain case-insensitive scan of the same paths (about 1.5×
  // it), not in ms: a loaded machine slows both alike, and the best of five
  // leaves out a run the scheduler preempted.
  it('ranks 50 000 paths within a few times a plain scan of them and returns 50', () => {
    const paths = Array.from({ length: 50_000 }, (_, i) => `src/dir${i % 97}/file${i}.ts`);
    const timed = (run: () => unknown) => {
      const start = performance.now();
      run();
      return performance.now() - start;
    };
    let rank = Infinity;
    let scan = Infinity;
    for (let i = 0; i < 5; i++) {
      scan = Math.min(
        scan,
        timed(() => paths.filter((p) => p.toLowerCase().includes('file1'))),
      );
      rank = Math.min(
        rank,
        timed(() => rankFiles(paths, 'file1', 50)),
      );
    }
    expect(rank).toBeLessThan(scan * 4);
    expect(rankFiles(paths, 'file1', 50)).toHaveLength(50);
  });
});

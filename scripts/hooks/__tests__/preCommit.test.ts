import { describe, it, expect } from 'vitest';
import { batches, splitZ } from '../files.mjs';
import { needsProjectChecks, planChecks } from '../preCommit.mjs';

describe('splitZ', () => {
  it("reads git's NUL-terminated paths, spaces and newlines kept", () => {
    expect(splitZ('src/a.ts\0docs/my notes.md\0odd\nname.css\0')).toEqual([
      'src/a.ts',
      'docs/my notes.md',
      'odd\nname.css',
    ]);
  });

  it('reads no output as no paths', () => {
    expect(splitZ('')).toEqual([]);
  });
});

describe('planChecks', () => {
  const staged = [
    'src/a.ts',
    'src/b.tsx',
    'package.json',
    'README.md',
    'src/x.css',
    'scripts/c.mjs',
    'scripts/d.cjs',
    'e.config.js',
    'logo.svg',
  ];

  it('checks fully staged files at their paths: prettier on ts/tsx/js/mjs/cjs/json/md/css, eslint on ts/tsx/js/mjs/cjs', () => {
    expect(planChecks(staged, [])).toEqual({
      prettier: {
        paths: [
          'src/a.ts',
          'src/b.tsx',
          'package.json',
          'README.md',
          'src/x.css',
          'scripts/c.mjs',
          'scripts/d.cjs',
          'e.config.js',
        ],
        stdin: [],
      },
      eslint: {
        paths: ['src/a.ts', 'src/b.tsx', 'scripts/c.mjs', 'scripts/d.cjs', 'e.config.js'],
        stdin: [],
      },
    });
  });

  it('checks a partially staged file from the index; an unstaged-only file not at all', () => {
    expect(planChecks(staged, ['src/a.ts', 'README.md', 'src/unstaged-only.ts'])).toEqual({
      prettier: {
        paths: [
          'src/b.tsx',
          'package.json',
          'src/x.css',
          'scripts/c.mjs',
          'scripts/d.cjs',
          'e.config.js',
        ],
        stdin: ['src/a.ts', 'README.md'],
      },
      eslint: {
        paths: ['src/b.tsx', 'scripts/c.mjs', 'scripts/d.cjs', 'e.config.js'],
        stdin: ['src/a.ts'],
      },
    });
  });
});

describe('needsProjectChecks', () => {
  it('runs the whole-project checks on any TypeScript change, and only then', () => {
    expect(needsProjectChecks(['README.md', 'src/gone.ts'])).toBe(true);
    expect(needsProjectChecks(['README.md', 'package.json', 'scripts/c.mjs'])).toBe(false);
  });
});

describe('batches', () => {
  it('splits paths so no batch outgrows the budget, keeping order', () => {
    expect(batches(['aaaa', 'bbbb', 'cccc'], 10)).toEqual([['aaaa', 'bbbb'], ['cccc']]);
  });

  it('keeps a path longer than the budget in a batch of its own', () => {
    expect(batches(['a-very-long-path', 'b'], 5)).toEqual([['a-very-long-path'], ['b']]);
  });

  it('makes no batch from no paths', () => {
    expect(batches([])).toEqual([]);
  });
});

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeBaseline, mergeKnown } from '../baselineMerge.mjs';

const BASE = {
  coverage: { lines: 52, functions: 46, branches: 47 },
  lint: { effect: 4, ipc: 2, raw: 0 },
};

describe('mergeBaseline', () => {
  it('takes the higher coverage floor and the lower lint count of the two sides', () => {
    const ours = { coverage: { ...BASE.coverage, lines: 53 }, lint: { ...BASE.lint, effect: 2 } };
    const theirs = {
      coverage: { ...BASE.coverage, branches: 48 },
      lint: { ...BASE.lint, effect: 3, ipc: 1 },
    };
    expect(mergeBaseline(BASE, ours, theirs)).toEqual({
      coverage: { lines: 53, functions: 46, branches: 48 },
      lint: { effect: 2, ipc: 1, raw: 0 },
    });
  });

  it('keeps a count one side added and drops one a side removed', () => {
    const ours = { ...BASE, lint: { effect: 4, ipc: 2, raw: 0, 'bus-emit': 1 } };
    const theirs = { ...BASE, lint: { effect: 4, ipc: 2 } };
    expect(mergeBaseline(BASE, ours, theirs).lint).toEqual({ effect: 4, ipc: 2, 'bus-emit': 1 });
  });

  it('refuses a section it does not know when the sides differ', () => {
    expect(() => mergeBaseline(BASE, { ...BASE, other: 1 }, { ...BASE, other: 2 })).toThrow(
      /"other" differs/,
    );
  });
});

describe('mergeKnown', () => {
  const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((from) => ({ from, to: 'x' }));

  it('keeps only what both sides still have, plus what either added', () => {
    expect(mergeKnown([a, b, c], [b, c, d], [a, c])).toEqual([c, d]);
  });

  it('treats a missing base as nothing known before', () => {
    expect(mergeKnown(null, [a], [b])).toEqual([a, b]);
  });
});

describe('the driver', () => {
  it('writes the merge to ours, formatted as the files are', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baseline-merge-'));
    try {
      const file = (name: string, value: unknown) => {
        writeFileSync(join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
        return join(dir, name);
      };
      const ours = file('ours', { ...BASE, lint: { ...BASE.lint, effect: 1 } });
      const args = [
        file('base', BASE),
        ours,
        file('theirs', { ...BASE, lint: { ...BASE.lint, ipc: 0 } }),
      ];
      execFileSync(process.execPath, [join(__dirname, '../baselineMerge.mjs'), ...args], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      expect(readFileSync(ours, 'utf8')).toBe(
        `${JSON.stringify({ ...BASE, lint: { effect: 1, ipc: 0, raw: 0 } }, null, 2)}\n`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 and leaves ours alone on a file that is not JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'baseline-merge-'));
    try {
      const [base, ours, theirs] = ['base', 'ours', 'theirs'].map((n) => join(dir, n));
      writeFileSync(base!, '{}');
      writeFileSync(ours!, '<<<<<<< not json');
      writeFileSync(theirs!, '{}');
      expect(() =>
        execFileSync(
          process.execPath,
          [join(__dirname, '../baselineMerge.mjs'), base!, ours!, theirs!],
          {
            env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
            stdio: 'pipe',
          },
        ),
      ).toThrow();
      expect(readFileSync(ours!, 'utf8')).toBe('<<<<<<< not json');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeBaseline } from '../baselineMerge.mjs';

const BASE = { coverage: { lines: 52, functions: 46, branches: 47 } };

describe('mergeBaseline', () => {
  it('takes the higher coverage floor of the two sides', () => {
    const ours = { coverage: { ...BASE.coverage, lines: 53 } };
    const theirs = { coverage: { ...BASE.coverage, branches: 48 } };
    expect(mergeBaseline(BASE, ours, theirs)).toEqual({
      coverage: { lines: 53, functions: 46, branches: 48 },
    });
  });

  it('keeps a floor one side added and drops one a side removed', () => {
    const ours = { coverage: { ...BASE.coverage, statements: 50 } };
    const theirs = { coverage: { lines: 52, functions: 46 } };
    expect(mergeBaseline(BASE, ours, theirs).coverage).toEqual({
      lines: 52,
      functions: 46,
      statements: 50,
    });
  });

  it('keeps a section one side added', () => {
    expect(mergeBaseline(BASE, { ...BASE, tests: { count: 10 } }, BASE)).toEqual({
      ...BASE,
      tests: { count: 10 },
    });
  });

  it('drops a section a side removed, whatever the other did to it', () => {
    const base = { ...BASE, lint: { effect: 4 } };
    expect(mergeBaseline(base, BASE, { ...BASE, lint: { effect: 3 } })).toEqual(BASE);
  });

  it('refuses a section it does not know when the sides differ', () => {
    expect(() => mergeBaseline(BASE, { ...BASE, other: 1 }, { ...BASE, other: 2 })).toThrow(
      /"other" differs/,
    );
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
      const ours = file('ours', { coverage: { ...BASE.coverage, lines: 53 } });
      const args = [
        file('base', BASE),
        ours,
        file('theirs', { coverage: { ...BASE.coverage, branches: 48 } }),
      ];
      execFileSync(process.execPath, [join(__dirname, '../baselineMerge.mjs'), ...args], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      });
      expect(readFileSync(ours, 'utf8')).toBe(
        `${JSON.stringify({ coverage: { lines: 53, functions: 46, branches: 48 } }, null, 2)}\n`,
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

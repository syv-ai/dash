import { describe, expect, it } from 'vitest';
import { cliArgs } from '../cliArgs.mjs';

const KNOWN = ['--dir', '--pairs', '--runs', '--main'];

describe('cliArgs', () => {
  it('gives each flag the values after it, up to the next flag', () => {
    const args = cliArgs(KNOWN, ['--pairs', '3,4', '3,2', '--main', '--dir', '/tmp/p']);
    expect(args.list('--pairs')).toEqual(['3,4', '3,2']);
    expect(args.has('--main')).toBe(true);
    expect(args.value('--dir')).toBe('/tmp/p');
    expect(args.list('--runs')).toEqual([]);
    expect(args.value('--runs', 'x')).toBe('x');
  });

  it('refuses a value flag given no value', () => {
    expect(() => cliArgs(KNOWN, ['--dir', '--main']).value('--dir')).toThrow(/--dir needs a value/);
  });

  it("drops pnpm's -- separator", () => {
    expect(cliArgs(KNOWN, ['--', '--dir', '/tmp/p']).value('--dir')).toBe('/tmp/p');
  });

  it('refuses a flag it does not know, and a value before any flag', () => {
    expect(() => cliArgs(KNOWN, ['--window', '1200'])).toThrow(/unknown flag --window/);
    expect(() => cliArgs(KNOWN, ['3,4'])).toThrow(/unexpected argument 3,4/);
  });

  it('reads a positive integer, the fallback without the flag', () => {
    expect(cliArgs(KNOWN, ['--runs', '3']).number('--runs', 2)).toBe(3);
    expect(cliArgs(KNOWN, []).number('--runs', 2)).toBe(2);
  });

  it.each([['0'], ['-1'], ['2.5'], ['abc'], ['1e3']])(
    'refuses --runs %s, naming the flag',
    (value) => {
      expect(() => cliArgs(KNOWN, ['--runs', value]).number('--runs', 2)).toThrow(
        `--runs takes a positive integer (got ${value})`,
      );
    },
  );

  it('refuses a number flag given no value', () => {
    expect(() => cliArgs(KNOWN, ['--runs']).number('--runs', 2)).toThrow(
      /--runs takes a positive integer \(got nothing\)/,
    );
  });
});

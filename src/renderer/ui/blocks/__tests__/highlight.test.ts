import { describe, expect, it } from 'vitest';
import { highlight, type CodePart } from '../highlight';

const text = (parts: CodePart[]): string =>
  parts.map((p) => (typeof p === 'string' ? p : text(p.parts))).join('');
const looks = (parts: CodePart[]): (string | undefined)[] =>
  parts.flatMap((p) => (typeof p === 'string' ? [] : [p.look, ...looks(p.parts)]));

describe('highlight', () => {
  const code = 'const a = `x ${1}`; // <b>\n';

  it('colours a known language, and keeps the code as it was', () => {
    for (const lang of ['ts', 'TypeScript', 'ts title="a.ts"', 'ts{1,2}']) {
      const parts = highlight(code, lang);
      expect(text(parts)).toBe(code);
      expect(looks(parts)).toContain('text-syntax-keyword');
      expect(looks(parts)).toContain('text-ink-3');
    }
  });

  it('colours the word that is the command in a shell, not its namesake among the arguments', () => {
    const parts = highlight('CI=1 pnpm test -u && echo x', 'bash');
    const named = parts.flatMap((p) =>
      typeof p === 'string' || p.look !== 'text-syntax-name' ? [] : [text(p.parts)],
    );
    expect(named).toEqual(['pnpm', 'echo']);
  });

  it('leaves a language it does not know, and code too long, plain', () => {
    expect(highlight(code, undefined)).toEqual([code]);
    expect(highlight(code, 'nonesuch')).toEqual([code]);
    const long = code.repeat(1000);
    expect(highlight(long, 'ts')).toEqual([long]);
  });
});

import { describe, expect, it } from 'vitest';
import { commentPlace } from '../commentPlace';

describe('a comment’s place', () => {
  const lines = { startLine: 3, endLine: 5 };
  const onFile = { startLine: null, endLine: null };

  it('follows its file in a list or a prompt, as a PR thread’s does', () => {
    expect(commentPlace(lines, 'a.ts')).toBe('a.ts:3-5');
    expect(commentPlace({ startLine: 3, endLine: 3 }, 'a.ts')).toBe('a.ts:3');
    expect(commentPlace(onFile, 'a.ts')).toBe('a.ts (file)');
  });

  it('stands alone where its file is named already', () => {
    expect(commentPlace(lines)).toBe('L3–5');
    expect(commentPlace(onFile)).toBe('File');
  });
});

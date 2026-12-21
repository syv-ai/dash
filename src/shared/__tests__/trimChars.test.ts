import { describe, it, expect } from 'vitest';
import { trim, trimEnd } from '../trimChars';

describe('trimEnd', () => {
  it('strips a run of the characters at the end only', () => {
    expect(trimEnd('//a//b///', '/')).toBe('//a//b');
  });

  it('strips any mix of the characters', () => {
    expect(trimEnd('C:\\dir/\\/', '/\\')).toBe('C:\\dir');
  });

  it('leaves text without them as it is', () => {
    expect(trimEnd('a/b', '/')).toBe('a/b');
  });

  it('empties text made only of them', () => {
    expect(trimEnd('///', '/')).toBe('');
    expect(trimEnd('', '/')).toBe('');
  });

  it('leaves a surrogate pair at the end whole', () => {
    expect(trimEnd('a😀', '/')).toBe('a😀');
    expect(trimEnd('a😀//', '/')).toBe('a😀');
  });
});

describe('trim', () => {
  it('strips a run of the characters at both ends', () => {
    expect(trim('--a-b--', '-')).toBe('a-b');
  });

  it('empties text made only of them', () => {
    expect(trim('___', '_')).toBe('');
    expect(trim('', '_')).toBe('');
  });

  it('leaves text without them as it is', () => {
    expect(trim('😀a😀', '-')).toBe('😀a😀');
  });
});

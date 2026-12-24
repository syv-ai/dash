import { describe, it, expect } from 'vitest';
import { linkRange, osc7Path } from '../fileLinkTarget';

describe('osc7Path', () => {
  it("reads the shell's folder, a Windows one from its drive", () => {
    expect(osc7Path('file://mac.local/Users/me/a%20b', false)).toBe('/Users/me/a b');
    expect(osc7Path('file://pc/C:/Users/me', true)).toBe('C:/Users/me');
    expect(osc7Path('https://x/y', false)).toBeNull();
    expect(osc7Path('not a url', false)).toBeNull();
  });

  it('reads a host as the share on Windows only', () => {
    expect(osc7Path('file://srv/share/dir', true)).toBe('\\\\srv\\share\\dir');
    expect(osc7Path('file://localhost/C:/Users/me', true)).toBe('C:/Users/me');
    expect(osc7Path('file://srv/share/dir', false)).toBe('/share/dir');
  });

  it("reads Git Bash's drive folder as the drive on Windows", () => {
    expect(osc7Path('file://pc/c/Users/me', true)).toBe('C:/Users/me');
    expect(osc7Path('file://pc/c', true)).toBe('C:/');
    expect(osc7Path('file://pc/c/Users/me', false)).toBe('/c/Users/me');
  });
});

describe('linkRange', () => {
  it('puts the caret at line:col, col 1 when absent', () => {
    expect(linkRange(12, 4)).toEqual({
      startLineNumber: 12,
      startColumn: 4,
      endLineNumber: 12,
      endColumn: 4,
    });
    expect(linkRange(3)?.startColumn).toBe(1);
  });

  it('is none without a line', () => {
    expect(linkRange()).toBeUndefined();
  });
});

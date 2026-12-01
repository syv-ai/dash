import { describe, it, expect } from 'vitest';
import { linkRange, osc7Path, resolveLinkPath } from '../fileLinkTarget';

describe('resolveLinkPath', () => {
  it('resolves a relative path against the cwd', () => {
    expect(resolveLinkPath('/w/task/src', './a/b.ts')).toBe('/w/task/src/a/b.ts');
    expect(resolveLinkPath('/w/task/src', '../lib/c.ts')).toBe('/w/task/lib/c.ts');
  });

  it('keeps an absolute path', () => {
    expect(resolveLinkPath('/elsewhere', '/w/task/a.ts')).toBe('/w/task/a.ts');
  });

  it('resolves a Windows drive path, keeping its root', () => {
    expect(resolveLinkPath('C:\\w\\task', 'src\\a.ts')).toBe('C:/w/task/src/a.ts');
    expect(resolveLinkPath('C:/w/task', '..\\..\\..\\a.ts')).toBe('C:/a.ts');
    expect(resolveLinkPath('/w/task', 'D:\\x\\.\\b.ts')).toBe('D:/x/b.ts');
  });

  it('resolves a share path, keeping the share', () => {
    expect(resolveLinkPath('\\\\srv\\share\\task', '..\\..\\a.ts')).toBe('\\\\srv\\share\\a.ts');
  });

  it('gives up when neither is absolute', () => {
    expect(resolveLinkPath('task', 'src/a.ts')).toBeNull();
  });
});

describe('osc7Path', () => {
  it("reads the shell's folder, a Windows one from its drive", () => {
    expect(osc7Path('file://mac.local/Users/me/a%20b')).toBe('/Users/me/a b');
    expect(osc7Path('file://pc/C:/Users/me')).toBe('C:/Users/me');
    expect(osc7Path('https://x/y')).toBeNull();
    expect(osc7Path('not a url')).toBeNull();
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

import { describe, expect, it } from 'vitest';
import { basename, dirname, isAbsoluteFolder, pathIn } from '../paths';

describe('isAbsoluteFolder', () => {
  it('knows a full path on any platform', () => {
    expect(isAbsoluteFolder('/Users/me/lib')).toBe(true);
    expect(isAbsoluteFolder('C:\\code')).toBe(true);
    expect(isAbsoluteFolder('\\\\server\\share')).toBe(true);
    expect(isAbsoluteFolder('~/lib')).toBe(false);
    expect(isAbsoluteFolder('../lib')).toBe(false);
  });
});

describe('pathIn', () => {
  it('names a path inside the folder with forward slashes', () => {
    expect(pathIn('/w', '/w/src/a b.ts')).toBe('src/a b.ts');
    expect(pathIn('/w/', '/w/a.ts')).toBe('a.ts');
    expect(pathIn('/', '/a/b')).toBe('a/b');
  });

  it("is '' for the folder itself", () => {
    expect(pathIn('/w', '/w')).toBe('');
    expect(pathIn('/w', '/w/')).toBe('');
  });

  it('needs a whole name to match, and both paths absolute', () => {
    expect(pathIn('/w', '/w2/a.ts')).toBeNull();
    expect(pathIn('/w/src', '/w/a.ts')).toBeNull();
    expect(pathIn('/w', 'w/a.ts')).toBeNull();
    expect(pathIn('w', '/w/a.ts')).toBeNull();
  });

  it("reads a Windows path by either separator, whatever the drive letter's case", () => {
    expect(pathIn('C:\\Users\\me', 'C:\\Users\\me\\src\\a.ts')).toBe('src/a.ts');
    expect(pathIn('c:/Users/me', 'C:\\Users\\me\\a.ts')).toBe('a.ts');
    expect(pathIn('C:\\', 'C:\\a\\b.ts')).toBe('a/b.ts');
    expect(pathIn('C:\\Users\\me', 'D:\\Users\\me\\a.ts')).toBeNull();
    expect(pathIn('\\\\server\\share', '\\\\server\\share\\a.ts')).toBe('a.ts');
  });

  it('keeps a name that differs only in case outside', () => {
    expect(pathIn('/Users/me', '/users/me/a.ts')).toBeNull();
  });
});

describe('basename and dirname', () => {
  it('split on either separator, past trailing ones', () => {
    expect(basename('/Users/me/repo/')).toBe('repo');
    expect(basename('C:\\code\\repo')).toBe('repo');
    expect(basename('/')).toBe('/');
    expect(dirname('/Users/me/repo/')).toBe('/Users/me');
    expect(dirname('C:\\code\\repo')).toBe('C:\\code');
    expect(dirname('/repo')).toBe('/');
  });
});

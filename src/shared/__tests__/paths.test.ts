import { describe, expect, it } from 'vitest';
import {
  basename,
  dirname,
  homeRelative,
  isAbsolutePath,
  isRootPath,
  pathIn,
  pathRoot,
} from '../paths';

describe('isAbsolutePath', () => {
  it('knows a full path on any platform', () => {
    expect(isAbsolutePath('/Users/me/lib')).toBe(true);
    expect(isAbsolutePath('C:\\code')).toBe(true);
    expect(isAbsolutePath('C:/code')).toBe(true);
    expect(isAbsolutePath('\\\\server\\share')).toBe(true);
    expect(isAbsolutePath('~/lib')).toBe(false);
    expect(isAbsolutePath('../lib')).toBe(false);
  });
});

describe('pathIn', () => {
  it('names a path inside the folder with forward slashes', () => {
    expect(pathIn('/w', '/w/src/a b.ts')).toBe('src/a b.ts');
    expect(pathIn('/w/', '/w/a.ts')).toBe('a.ts');
    expect(pathIn('/', '/a/b')).toBe('a/b');
  });

  it('keeps # and % in a name as they are', () => {
    expect(pathIn('/w', '/w/#1/100%.md')).toBe('#1/100%.md');
    expect(pathIn('/w#x', '/w#x/a%20b')).toBe('a%20b');
  });

  it('does not throw on a lone surrogate', () => {
    expect(pathIn('/w', '/w/\uD800.ts')).toBe('\uD800.ts');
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

  it('refuses a path that is not normalised inside the folder', () => {
    expect(pathIn('/w', '/w/../etc/passwd')).toBeNull();
    expect(pathIn('/w', '/w/./a.ts')).toBeNull();
    expect(pathIn('/w', '/w//a.ts')).toBeNull();
  });

  it('reads a Windows path by either separator, ignoring case as Windows does', () => {
    expect(pathIn('C:\\Users\\me', 'C:\\Users\\me\\src\\a.ts')).toBe('src/a.ts');
    expect(pathIn('c:/users/ME', 'C:\\Users\\me\\Src\\a.ts')).toBe('Src/a.ts');
    expect(pathIn('C:\\', 'C:\\a\\b.ts')).toBe('a/b.ts');
    expect(pathIn('C:\\Users\\me', 'D:\\Users\\me\\a.ts')).toBeNull();
    expect(pathIn('\\\\server\\share', '\\\\server\\share\\a.ts')).toBe('a.ts');
    expect(pathIn('\\\\server\\share\\', '\\\\Server\\Share')).toBe('');
    expect(pathIn('\\\\server\\share', '\\\\server\\other\\a.ts')).toBeNull();
  });

  it('reads a POSIX name that holds a backslash as one name', () => {
    expect(pathIn('/w', '/w/a\\b.ts')).toBe('a\\b.ts');
    expect(pathIn('/w/a', '/w/a\\b.ts')).toBeNull();
  });

  it('keeps a POSIX name that differs only in case outside', () => {
    expect(pathIn('/Users/me', '/users/me/a.ts')).toBeNull();
  });
});

describe('basename and dirname', () => {
  it('split a POSIX path on / alone: a backslash is part of a name there', () => {
    expect(basename('/w/a\\b')).toBe('a\\b');
    expect(basename('/w/a\\')).toBe('a\\');
    expect(dirname('/w/a\\b')).toBe('/w');
  });

  it('split on either separator, past trailing ones', () => {
    expect(basename('/Users/me/repo/')).toBe('repo');
    expect(basename('C:\\code\\repo')).toBe('repo');
    expect(basename('/')).toBe('/');
    expect(dirname('/Users/me/repo/')).toBe('/Users/me');
    expect(dirname('C:\\code\\repo')).toBe('C:\\code');
    expect(dirname('/repo')).toBe('/');
  });

  it("keep a root's own separator", () => {
    expect(dirname('C:\\repo')).toBe('C:\\');
    expect(dirname('C:\\')).toBe('C:\\');
    expect(dirname('/')).toBe('/');
    expect(dirname('\\\\server\\share\\')).toBe('\\\\server\\share');
    expect(dirname('\\\\server\\share\\repo')).toBe('\\\\server\\share');
  });
});

describe('roots', () => {
  it('knows a root, and what a path starts from', () => {
    expect(isRootPath('/')).toBe(true);
    expect(isRootPath('C:\\')).toBe(true);
    expect(isRootPath('\\\\server\\share\\')).toBe(true);
    expect(isRootPath('/a')).toBe(false);
    expect(isRootPath('C:\\a')).toBe(false);
    expect(pathRoot('C:/a')).toBe('C:/');
    expect(pathRoot('a/b')).toBe('');
  });
});

describe('homeRelative', () => {
  it('reads ~ and ~/ everywhere, and ~\\ only on Windows', () => {
    expect(homeRelative('~', false)).toBe('');
    expect(homeRelative('~/code', false)).toBe('code');
    expect(homeRelative('~\\code', false)).toBeNull();
    expect(homeRelative('~\\code', true)).toBe('code');
    expect(homeRelative('~/code', true)).toBe('code');
    expect(homeRelative('~me/code', true)).toBeNull();
    expect(homeRelative('/code', false)).toBeNull();
  });
});

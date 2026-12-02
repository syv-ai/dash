import { describe, it, expect } from 'vitest';
import { parseIgnoredListingZ, parseLsFilesStageZ } from '../repoListing';

// `git ls-files -z --others --ignored --exclude-standard --directory` emits
// NUL-separated paths; collapsed directories carry a trailing slash.
const z = (...paths: string[]) => paths.map((p) => `${p}\0`).join('');
const paths = (out: string) => parseIgnoredListingZ(out).map((e) => e.path);

describe('parseIgnoredListingZ', () => {
  it('strips trailing slashes into a dir flag and sorts', () => {
    expect(parseIgnoredListingZ(z('node_modules/', '.env', 'build/'))).toEqual([
      { path: '.env', dir: false },
      { path: 'build', dir: true },
      { path: 'node_modules', dir: true },
    ]);
  });

  it('drops entries nested under an already-listed directory', () => {
    // Git lists both `.claude/` and its children when the directory holds a
    // nested repo (`.claude/worktrees/<task>/.git`).
    const out = z('.claude/', '.claude/settings.local.json', '.claude/worktrees/', '.env');
    expect(paths(out)).toEqual(['.claude', '.env']);
  });

  it('keeps siblings whose name merely shares a prefix', () => {
    const out = z('foo/', 'foo-bar', 'foo/x', 'foobar/');
    expect(paths(out)).toEqual(['foo', 'foo-bar', 'foobar']);
  });

  it('checks every ancestor, not just the immediate parent', () => {
    const out = z('a/', 'a/b/c/d.txt');
    expect(paths(out)).toEqual(['a']);
  });

  it('returns an empty list for empty output', () => {
    expect(parseIgnoredListingZ('')).toEqual([]);
  });
});

describe('parseLsFilesStageZ', () => {
  it('flags symlinks and lists a conflicted path once', () => {
    const out = [
      '100644 aaa 0\tsrc/a.ts',
      '120000 bbb 0\tlink',
      '100644 ccc 1\tboth.ts',
      '100644 ddd 2\tboth.ts',
      '',
    ].join('\0');
    expect(parseLsFilesStageZ(out)).toEqual([
      { path: 'src/a.ts', symlink: false },
      { path: 'link', symlink: true },
      { path: 'both.ts', symlink: false },
    ]);
  });
});

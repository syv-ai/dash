import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CONTENT_MAX_PER_FILE } from '@shared/search';
import {
  grepScope,
  parseGrepZ,
  searchFolderContents,
  searchPlainFolder,
  searchWorkingTree,
} from '../contentSearch';

/** A name git's own syntax could take apart. */
const ODD_NAME = windowsLacks('colons in a name') ? 'a b;c.md' : 'a b:c.md';

let repo: string;
let plain: string;
let outside: string;

const write = (root: string, file: string, text: string | Buffer) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'content-search-repo-'));
  plain = fs.mkdtempSync(path.join(os.tmpdir(), 'content-search-plain-'));
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo });
  git('init', '-q');
  write(repo, '.gitignore', 'ignored.txt\n');
  write(repo, 'src/app.ts', 'const a = 1;\nexport const Needle = a;\n');
  write(repo, ODD_NAME, 'one needle here\n');
  write(repo, 'docs/ünï.md', 'NEEDLE in a non-ASCII path\n');
  write(repo, 'many.txt', Array.from({ length: 40 }, () => 'needle').join('\n'));
  git('add', '.');
  git('commit', '-qm', 'init');
  write(repo, 'new.ts', 'an untracked needle\n');
  write(repo, 'ignored.txt', 'an ignored needle\n');
  write(repo, 'bin.dat', Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0, 1, 2]));

  write(plain, 'notes/plan.md', 'step one\nthe NEEDLE step\n');
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'content-search-outside-'));
  write(plain, 'dos.txt', 'first\r\na needle, Windows-style\r\n');
  write(plain, 'blob.bin', Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0, 1]));
});

afterAll(async () => {
  await removeDir(repo);
  await removeDir(plain);
  await removeDir(outside);
});

const paths = (r: { files: { path: string }[] }) => r.files.map((f) => f.path).sort();

describe('parseGrepZ', () => {
  // git grep -n --column -z: <path>\0<line>\0<byte column>\0<text>\n, one per matching line.
  it('reads each record, placing the match again in the text', () => {
    const out = 'a b:c.md\x001\x005\x00one needle here\nsrc/ü.ts\x002\x0014\x00x Needle\n';
    expect(parseGrepZ(out, 'needle')).toEqual({
      files: [
        {
          path: 'a b:c.md',
          matches: [{ line: 1, column: 5, preview: 'one needle here', start: 4, end: 10 }],
        },
        {
          path: 'src/ü.ts',
          matches: [{ line: 2, column: 3, preview: 'x Needle', start: 2, end: 8 }],
        },
      ],
      truncated: false,
    });
  });

  it('leaves a Windows line ending out of the preview', () => {
    const [match] = parseGrepZ('a.md\x001\x001\x00a needle\r\n', 'needle').files[0]!.matches;
    expect(match).toEqual({ line: 1, column: 3, preview: 'a needle', start: 2, end: 8 });
  });

  it('leaves out a record the output cut off', () => {
    const out = 'a.md\x001\x001\x00needle\nb.md\x003\x001\x00need';
    expect(paths(parseGrepZ(out, 'needle'))).toEqual(['a.md']);
  });

  it('cuts a long line round its match', () => {
    const line = `${'x'.repeat(1000)}needle${'y'.repeat(1000)}`;
    const [match] = parseGrepZ(`a.md\x001\x001001\x00${line}\n`, 'needle').files[0]!.matches;
    expect(match!.preview.length).toBe(240);
    expect(match!.preview.slice(match!.start, match!.end)).toBe('needle');
    expect(match!.column).toBe(1001);
  });
});

describe('grepScope', () => {
  it('names the asked paths to git while they fit a command line', () => {
    const scope = grepScope(['a.ts', 'b c.md']);
    expect(scope.pathspecs).toEqual(['a.ts', 'b c.md']);
    expect(scope.keep).toBeUndefined();
  });

  it('past the budget in characters, searches everything and keeps the asked paths', () => {
    // Few paths, but long: a count alone would pass them all on the command line.
    const long = Array.from({ length: 150 }, (_, i) => `${'deep/'.repeat(40)}file${i}.ts`);
    const scope = grepScope(long);
    expect(scope.pathspecs).toEqual(['.']);
    expect(scope.keep?.(long[3]!)).toBe(true);
    expect(scope.keep?.('other.ts')).toBe(false);
  });

  it('searches everything with no paths asked', () => {
    expect(grepScope(undefined)).toEqual({ pathspecs: ['.'], keep: undefined });
  });
});

describe('searchWorkingTree', () => {
  it('finds only the asked files when they outgrow the command line', async () => {
    const asked = ['new.ts', ...Array.from({ length: 150 }, (_, i) => `${'x/'.repeat(100)}${i}`)];
    expect(paths(await searchWorkingTree(repo, 'needle', asked))).toEqual(['new.ts']);
  });

  it('finds tracked and untracked files, case ignored, and skips ignored and binary ones', async () => {
    const found = await searchWorkingTree(repo, 'needle');
    expect(paths(found)).toEqual([ODD_NAME, 'docs/ünï.md', 'many.txt', 'new.ts', 'src/app.ts']);
    const app = found.files.find((f) => f.path === 'src/app.ts')!;
    expect(app.matches).toEqual([
      { line: 2, column: 14, preview: 'export const Needle = a;', start: 13, end: 19 },
    ]);
  });

  it('caps one file’s lines and says it did', async () => {
    const found = await searchWorkingTree(repo, 'needle');
    expect(found.files.find((f) => f.path === 'many.txt')!.matches).toHaveLength(
      CONTENT_MAX_PER_FILE,
    );
    expect(found.truncated).toBe(true);
  });

  it('searches only the paths asked, taken literally', async () => {
    expect(paths(await searchWorkingTree(repo, 'needle', [ODD_NAME, 'new.ts']))).toEqual([
      ODD_NAME,
      'new.ts',
    ]);
    expect(await searchWorkingTree(repo, 'needle', [])).toEqual({ files: [], truncated: false });
  });

  it('lists what came before the output outgrew its buffer, as truncated', async () => {
    const found = await searchWorkingTree(repo, 'needle', undefined, 80);
    expect(found.truncated).toBe(true);
    expect(found.files.length).toBeGreaterThan(0);
    expect(found.files.length).toBeLessThan(5);
  });

  it('finds nothing as an answer, not a failure', async () => {
    expect(await searchWorkingTree(repo, 'no such text anywhere')).toEqual({
      files: [],
      truncated: false,
    });
  });
});

describe('searchPlainFolder', () => {
  it('scans a folder in no repository, binary files passed over', async () => {
    const found = await searchFolderContents(plain, 'needle');
    expect(found.files).toEqual([
      {
        path: 'dos.txt',
        matches: [{ line: 2, column: 3, preview: 'a needle, Windows-style', start: 2, end: 8 }],
      },
      {
        path: 'notes/plan.md',
        matches: [{ line: 2, column: 5, preview: 'the NEEDLE step', start: 4, end: 10 }],
      },
    ]);
  });

  it('never reads through a link to a file outside the folder; a link inside it is read', async () => {
    const root = path.join(outside, 'scratch');
    write(outside, 'secret.txt', 'a needle outside the root\n');
    write(root, 'own.txt', 'a needle of its own\n');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
    fs.symlinkSync(path.join(root, 'own.txt'), path.join(root, 'inside.txt'));
    const found = paths(await searchPlainFolder(root, 'needle', 'links'));
    expect(found).not.toContain('link.txt');
    expect(found).toEqual(['inside.txt', 'own.txt']);
  });

  it('scans a project that is a folder inside a repository, as Dash lists it, paths its own', async () => {
    const found = await searchFolderContents(path.join(repo, 'docs'), 'needle');
    expect(found.files.map((f) => f.path)).toEqual(['ünï.md']);
  });

  it('a newer scan under the same key replaces the one still going', async () => {
    const first = searchPlainFolder(plain, 'needle', 'k');
    const second = searchPlainFolder(plain, 'needle', 'k');
    await expect(first).rejects.toMatchObject({ code: 'SUPERSEDED' });
    expect(paths(await second)).toEqual(['dos.txt', 'notes/plan.md']);
  });
});

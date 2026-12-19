import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CONTENT_MAX_PER_FILE } from '@shared/search';
import {
  parseGrepZ,
  searchFolderContents,
  searchPlainFolder,
  searchWorkingTree,
} from '../contentSearch';

let repo: string;
let plain: string;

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
  write(repo, 'a b:c.md', 'one needle here\n');
  write(repo, 'docs/ünï.md', 'NEEDLE in a non-ASCII path\n');
  write(repo, 'many.txt', Array.from({ length: 40 }, () => 'needle').join('\n'));
  git('add', '.');
  git('commit', '-qm', 'init');
  write(repo, 'new.ts', 'an untracked needle\n');
  write(repo, 'ignored.txt', 'an ignored needle\n');
  write(repo, 'bin.dat', Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0, 1, 2]));

  write(plain, 'notes/plan.md', 'step one\nthe NEEDLE step\n');
  write(plain, 'blob.bin', Buffer.from([0x6e, 0x65, 0x65, 0x64, 0x6c, 0x65, 0, 1]));
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(plain, { recursive: true, force: true });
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

describe('searchWorkingTree', () => {
  it('finds tracked and untracked files, case ignored, and skips ignored and binary ones', async () => {
    const found = await searchWorkingTree(repo, 'needle');
    expect(paths(found)).toEqual(['a b:c.md', 'docs/ünï.md', 'many.txt', 'new.ts', 'src/app.ts']);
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
    expect(paths(await searchWorkingTree(repo, 'needle', ['a b:c.md', 'new.ts']))).toEqual([
      'a b:c.md',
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
        path: 'notes/plan.md',
        matches: [{ line: 2, column: 5, preview: 'the NEEDLE step', start: 4, end: 10 }],
      },
    ]);
  });

  it('scans a project that is a folder inside a repository, as Dash lists it, paths its own', async () => {
    const found = await searchFolderContents(path.join(repo, 'docs'), 'needle');
    expect(found.files.map((f) => f.path)).toEqual(['ünï.md']);
  });

  it('a newer scan under the same key replaces the one still going', async () => {
    const first = searchPlainFolder(plain, 'needle', 'k');
    const second = searchPlainFolder(plain, 'needle', 'k');
    await expect(first).rejects.toMatchObject({ code: 'SUPERSEDED' });
    expect(paths(await second)).toEqual(['notes/plan.md']);
  });
});

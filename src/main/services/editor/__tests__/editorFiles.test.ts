import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('@main/db/DatabaseService', () => ({
  databaseService: { getListedProjects: () => [], getTasksByPath: () => [] },
}));

import { readCommitFile, readWorking, writeWorking } from '@main/services/editor';

// The editor's reads compare a file with git (HEAD, the index, a commit), and
// its save refuses to overwrite a file that changed on disk since the read.

describe('the editor files', () => {
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();
  const file = (rel: string) => path.join(repo, rel);

  beforeEach(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-editor-files-')));
    git('init', '-q');
    fs.writeFileSync(file('a.txt'), 'committed\n');
    git('add', 'a.txt');
    git('commit', '-qm', 'one');
  });
  afterEach(() => removeDir(repo));

  it('reads the working copy against HEAD or the index', async () => {
    fs.writeFileSync(file('a.txt'), 'staged\n');
    git('add', 'a.txt');
    fs.writeFileSync(file('a.txt'), 'working\n');
    expect(await readWorking(repo, 'a.txt', 'HEAD')).toMatchObject({
      originalContent: 'committed\n',
      workingContent: 'working\n',
      isBinary: false,
      isLargeFile: false,
    });
    expect(await readWorking(repo, 'a.txt', 'index')).toMatchObject({
      originalContent: 'staged\n',
    });
  });

  it('reads a plain folder with the file on disk as its original', async () => {
    const plain = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-editor-plain-')));
    fs.writeFileSync(path.join(plain, 'n.md'), 'note\n');
    try {
      expect(await readWorking(plain, 'n.md', 'HEAD')).toMatchObject({
        originalContent: 'note\n',
        workingContent: 'note\n',
        language: 'markdown',
      });
    } finally {
      await removeDir(plain);
    }
  });

  it('reads a root commit as every file added', async () => {
    const head = git('rev-parse', 'HEAD');
    expect(await readCommitFile(repo, 'a.txt', head)).toMatchObject({
      originalContent: '',
      modifiedContent: 'committed\n',
    });
  });

  it('saves over the file it read, and leaves no temporary file beside it', async () => {
    const { mtimeMs, size } = fs.statSync(file('a.txt'));
    const result = await writeWorking(repo, 'a.txt', 'saved\n', { mtimeMs, sizeBytes: size });
    expect(result).toMatchObject({ ok: true, sizeBytes: 6 });
    expect(fs.readFileSync(file('a.txt'), 'utf8')).toBe('saved\n');
    expect(fs.readdirSync(repo).sort()).toEqual(['.git', 'a.txt']);
  });

  it.skipIf(windowsLacks('file modes'))(
    "keeps an existing file's mode, so a script stays executable",
    async () => {
      fs.chmodSync(file('a.txt'), 0o755);
      const { mtimeMs, size } = fs.statSync(file('a.txt'));
      expect(
        await writeWorking(repo, 'a.txt', 'saved\n', { mtimeMs, sizeBytes: size }),
      ).toMatchObject({ ok: true });
      expect(fs.statSync(file('a.txt')).mode & 0o777).toBe(0o755);
    },
  );

  it('refuses a save over a file that changed since the read, and writes nothing', async () => {
    const { mtimeMs, size } = fs.statSync(file('a.txt'));
    fs.writeFileSync(file('a.txt'), 'changed elsewhere\n');
    expect(await writeWorking(repo, 'a.txt', 'mine\n', { mtimeMs, sizeBytes: size })).toMatchObject(
      { ok: false, stale: true, currentSizeBytes: 18 },
    );
    expect(fs.readFileSync(file('a.txt'), 'utf8')).toBe('changed elsewhere\n');
  });

  it('creates a file that was not there, unless one appeared since', async () => {
    const created = { mtimeMs: 0, sizeBytes: 0 };
    expect(await writeWorking(repo, 'new.txt', 'hi\n', created)).toMatchObject({ ok: true });
    expect(await writeWorking(repo, 'new.txt', 'again\n', created)).toMatchObject({
      ok: false,
      stale: true,
    });
  });

  it('answers stale for a file deleted since the read', async () => {
    fs.rmSync(file('a.txt'));
    expect(await writeWorking(repo, 'a.txt', 'x', { mtimeMs: 1, sizeBytes: 1 })).toEqual({
      ok: false,
      stale: true,
      currentMtimeMs: 0,
      currentSizeBytes: 0,
    });
  });
});

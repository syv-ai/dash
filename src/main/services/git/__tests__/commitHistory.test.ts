import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { listCommitFiles, parseCommitLog, parseNumstat } from '../commitHistory';

// `git log --numstat --format=COMMIT_LOG_FORMAT`: \x1e opens a commit, \x1f
// splits its fields, \x1d closes them, then a blank line and its numstat rows.
const commit = (hash: string, body: string, ...numstat: string[]) =>
  `\x1e${hash}\x1f${hash.slice(0, 3)}\x1fAda\x1f1700000000\x1fSubject ${hash}\x1f${body}\x1d\n\n${numstat.join('\n')}\n`;

describe('parseCommitLog', () => {
  it('reads each commit with its lines summed across its files', () => {
    const out =
      commit('abc123', '', '5\t2\tsrc/a.ts', '3\t0\tsrc/b.ts') + commit('def456', '', '1\t1\tx.ts');
    expect(parseCommitLog(out)).toEqual([
      {
        hash: 'abc123',
        shortHash: 'abc',
        authorName: 'Ada',
        authorDate: 1700000000,
        subject: 'Subject abc123',
        body: '',
        additions: 8,
        deletions: 2,
      },
      expect.objectContaining({ hash: 'def456', additions: 1, deletions: 1 }),
    ]);
  });

  it('keeps a multi-line body whole, trimmed', () => {
    const [c] = parseCommitLog(commit('abc123', 'Line one\n\n5\t2\tnot a stat\n', '1\t0\ta.ts'));
    expect(c).toMatchObject({ body: 'Line one\n\n5\t2\tnot a stat', additions: 1, deletions: 0 });
  });

  it('counts binary files (- / -) as zero', () => {
    const [c] = parseCommitLog(commit('abc123', '', '-\t-\timg.png', '4\t1\tsrc/a.ts'));
    expect(c).toMatchObject({ additions: 4, deletions: 1 });
  });

  it('leaves a commit without numstat (a merge) at 0/0', () => {
    const out = commit('merge1', '') + commit('abc123', '', '2\t0\ta.ts');
    expect(parseCommitLog(out).map((c) => [c.hash, c.additions, c.deletions])).toEqual([
      ['merge1', 0, 0],
      ['abc123', 2, 0],
    ]);
  });

  it('is empty for empty output', () => {
    expect(parseCommitLog('')).toEqual([]);
  });
});

describe('parseNumstat', () => {
  it('keeps a path that holds a tab whole, and skips blank lines', () => {
    expect(parseNumstat('3\t1\ta\tb.txt\n\n-\t-\timg.png\n')).toEqual([
      { path: 'a\tb.txt', additions: 3, deletions: 1 },
      { path: 'img.png', additions: 0, deletions: 0 },
    ]);
  });
});

describe('listCommitFiles', () => {
  let repo: string;
  let root: string;
  let second: string;
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();

  beforeAll(() => {
    repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-commit-files-')));
    git('init', '-q');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    fs.writeFileSync(path.join(repo, 'gone.txt'), 'x\n');
    git('add', '.');
    git('commit', '-qm', 'root');
    root = git('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n2\nthree\n');
    fs.rmSync(path.join(repo, 'gone.txt'));
    fs.writeFileSync(path.join(repo, 'bin.dat'), Buffer.from([0, 1, 2]));
    git('add', '-A');
    git('commit', '-qm', 'second');
    second = git('rev-parse', 'HEAD');
  });
  afterAll(() => removeDir(repo));

  it("lists a commit's files against its parent, each with its line counts", async () => {
    expect(await listCommitFiles(repo, second)).toEqual([
      { path: 'a.txt', status: 'modified', staged: true, additions: 2, deletions: 1 },
      { path: 'bin.dat', status: 'added', staged: true, additions: 0, deletions: 0 },
      { path: 'gone.txt', status: 'deleted', staged: true, additions: 0, deletions: 1 },
    ]);
  });

  it('lists a root commit against the empty tree', async () => {
    expect(await listCommitFiles(repo, root)).toEqual([
      { path: 'a.txt', status: 'added', staged: true, additions: 2, deletions: 0 },
      { path: 'gone.txt', status: 'added', staged: true, additions: 1, deletions: 0 },
    ]);
  });

  it('lists a rename as one file, with the path it had', async () => {
    fs.renameSync(path.join(repo, 'a.txt'), path.join(repo, 'moved.txt'));
    git('add', '-A');
    git('commit', '-qm', 'rename');
    expect(await listCommitFiles(repo, git('rev-parse', 'HEAD'))).toEqual([
      {
        path: 'moved.txt',
        status: 'renamed',
        oldPath: 'a.txt',
        staged: true,
        additions: 0,
        deletions: 0,
      },
    ]);
  });

  it('keeps a renamed path with a space and unicode verbatim', async () => {
    fs.writeFileSync(path.join(repo, 'plain.txt'), 'x\n');
    git('add', '-A');
    git('commit', '-qm', 'plain');
    fs.renameSync(path.join(repo, 'plain.txt'), path.join(repo, 'møde notes.txt'));
    git('add', '-A');
    git('commit', '-qm', 'rename unicode');
    expect(await listCommitFiles(repo, git('rev-parse', 'HEAD'))).toEqual([
      {
        path: 'møde notes.txt',
        status: 'renamed',
        oldPath: 'plain.txt',
        staged: true,
        additions: 0,
        deletions: 0,
      },
    ]);
  });

  it('compares against a given base instead of the parent', async () => {
    expect((await listCommitFiles(repo, second, second)).length).toBe(0);
  });
});

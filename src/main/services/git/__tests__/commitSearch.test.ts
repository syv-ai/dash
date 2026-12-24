import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { limited, mergeCommitHits, searchCommits } from '../commitSearch';
import { gitHost } from '../GitHost';

let repo: string;
let empty: string;
const shas: Record<string, string> = {};

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-search-'));
  empty = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-search-empty-'));
  execFileSync('git', ['init', '-q'], { cwd: empty });
  const git = (author: string, ...args: string[]) =>
    execFileSync('git', ['-c', `user.name=${author}`, '-c', 'user.email=a@a', ...args], {
      cwd: repo,
      encoding: 'utf8',
    }).trim();
  git('x', 'init', '-q');
  const commit = (name: string, author: string, message: string, at: number) => {
    fs.writeFileSync(path.join(repo, `${name}.txt`), name);
    git(author, 'add', '.');
    execFileSync(
      'git',
      ['-c', `user.name=${author}`, '-c', 'user.email=a@a', 'commit', '-qm', message],
      {
        cwd: repo,
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: `@${at} +0000`,
          GIT_COMMITTER_DATE: `@${at} +0000`,
        },
      },
    );
    shas[name] = git(author, 'rev-parse', 'HEAD');
  };
  commit('one', 'Ada', 'Add the parser', 1_700_000_000);
  commit('two', 'Grace', 'Fix the Parser.test (a.b)', 1_700_000_100);
  commit('three', 'Linus', 'Unrelated change\n\nThe body names Parser too.', 1_700_000_200);
});

afterAll(async () => {
  await removeDir(repo);
  await removeDir(empty);
});

const hashes = (r: { commits: { hash: string }[] }) => r.commits.map((c) => c.hash);

describe('searchCommits', () => {
  it('finds a message, subject or body, case ignored, newest first', async () => {
    const found = await searchCommits(repo, 'parser');
    expect(hashes(found)).toEqual([shas.three, shas.two, shas.one]);
    expect(found.commits.every((c) => c.matched.includes('message'))).toBe(true);
  });

  it('takes the query as a fixed string', async () => {
    expect(hashes(await searchCommits(repo, '(a.b)'))).toEqual([shas.two]);
    expect(hashes(await searchCommits(repo, 'a.b)x'))).toEqual([]);
  });

  it('finds an author', async () => {
    const found = await searchCommits(repo, 'grace');
    expect(found.commits).toEqual([
      expect.objectContaining({ hash: shas.two, matched: ['author'] }),
    ]);
  });

  it('finds a commit by a typed sha', async () => {
    const found = await searchCommits(repo, shas.one!.slice(0, 7));
    expect(found.commits).toEqual([expect.objectContaining({ hash: shas.one, matched: ['sha'] })]);
  });

  it('keeps to a range', async () => {
    const found = await searchCommits(repo, 'parser', {
      range: { base: shas.one!, head: shas.two! },
    });
    expect(hashes(found)).toEqual([shas.two]);
  });

  it('finds the commits whose changes add or remove the text, case ignored', async () => {
    // one.txt holds "one", added by the first commit.
    const found = await searchCommits(repo, 'ONE', { changes: true });
    expect(found.commits).toEqual([
      expect.objectContaining({ hash: shas.one, matched: ['changes'] }),
    ]);
  });

  it('reads changes through the newest commits only', async () => {
    expect(hashes(await searchCommits(repo, 'one', { changes: true, window: 2 }))).toEqual([]);
    expect(hashes(await searchCommits(repo, 'two', { changes: true, window: 2 }))).toEqual([
      shas.two,
    ]);
  });

  it('says the search of changes stopped when it outran its time', async () => {
    // A real 1 ms timeout races git's own exit, so the kill is handed in as execFile reports it.
    const real = gitHost.exec.bind(gitHost);
    const exec = vi
      .spyOn(gitHost, 'exec')
      .mockImplementation((args, opts) =>
        args[0] === 'log'
          ? Promise.reject(Object.assign(new Error('timed out'), { killed: true }))
          : real(args, opts),
      );
    try {
      const found = await searchCommits(repo, 'one', { changes: true });
      expect(found).toEqual({ commits: [], truncated: false, stopped: true });
    } finally {
      exec.mockRestore();
    }
  });

  it('answers none in a repository with no commits yet', async () => {
    expect(await searchCommits(empty, 'parser')).toEqual({
      commits: [],
      truncated: false,
      stopped: false,
    });
    expect(await searchCommits(empty, 'parser', { changes: true })).toEqual({
      commits: [],
      truncated: false,
      stopped: false,
    });
  });
});

describe('mergeCommitHits', () => {
  const commit = (hash: string, authorDate: number) => ({
    hash,
    shortHash: hash,
    authorName: 'a',
    authorDate,
    subject: hash,
    body: '',
    additions: 0,
    deletions: 0,
  });

  it('lists a commit once with every way it matched, and passes on a cut', () => {
    const merged = mergeCommitHits([
      { matched: 'message', commits: [commit('b', 2), commit('a', 1)], truncated: true },
      { matched: 'author', commits: [commit('a', 1), commit('c', 3)], truncated: false },
    ]);
    expect(merged.commits.map((c) => [c.hash, c.matched])).toEqual([
      ['c', ['author']],
      ['b', ['message']],
      ['a', ['message', 'author']],
    ]);
    expect(merged.truncated).toBe(true);
  });

  it('is cut only when a way found more than it lists', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => commit(`c${i}`, i));
    expect(mergeCommitHits([{ matched: 'message', ...limited(many(100)) }]).truncated).toBe(false);
    const over = mergeCommitHits([{ matched: 'message', ...limited(many(101)) }]);
    expect(over.truncated).toBe(true);
    expect(over.commits).toHaveLength(100);
  });
});

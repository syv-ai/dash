import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GitService } from '../GitService';

/** Real git: base → a on main, base → b on `side`, merged into main; tagged. */
let root: string;
let repo: string;
const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: repo,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const sha = (ref: string) => git('rev-parse', ref);

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-graph-'));
  repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Ada');
  git('config', 'user.email', 'a@a');
  fs.writeFileSync(path.join(repo, 'f.txt'), 'one\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'side');
  fs.writeFileSync(path.join(repo, 'g.txt'), 'g\n');
  git('add', '.');
  git('commit', '-q', '-m', 'b');
  git('checkout', '-q', 'main');
  fs.writeFileSync(path.join(repo, 'f.txt'), 'one\ntwo\nthree\n');
  git('commit', '-q', '-am', 'a', '-m', 'the body');
  git('merge', '-q', '--no-ff', 'side', '-m', 'merge side');
  git('tag', 'v1');
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('GitService.getCommitGraph', () => {
  it('lays every commit out in topological order, the merge on two lanes', async () => {
    const graph = await GitService.getCommitGraph(repo);
    expect(graph.totalCount).toBe(4);
    expect(graph.maxLanes).toBe(2);
    expect(graph.commits.map((c) => [c.commit.subject, c.lane]).slice(0, 3)).toEqual([
      ['merge side', 0],
      ['b', 1],
      ['a', 0],
    ]);
    expect(graph.commits[3]!.commit.subject).toBe('base');
    const [merge] = graph.commits;
    expect(merge!.commit).toMatchObject({
      hash: sha('HEAD'),
      shortHash: expect.any(String),
      parents: [sha('HEAD^1'), sha('HEAD^2')],
      authorName: 'Ada',
      refs: [
        { name: 'main', type: 'head' },
        { name: 'v1', type: 'tag' },
      ],
    });
    expect(merge!.connections.map((c) => c.type)).toEqual(['straight', 'merge-out']);
  });

  it('pages with limit and skip, counting every commit when the page is full', async () => {
    const page = await GitService.getCommitGraph(repo, 2, 1);
    expect(page.commits.map((c) => c.commit.subject)).toEqual(['b', 'a']);
    expect(page.totalCount).toBe(4);
  });

  it('is empty outside a repository', async () => {
    expect(await GitService.getCommitGraph(root)).toEqual({
      commits: [],
      totalCount: 0,
      maxLanes: 0,
    });
  });
});

describe('GitService.getCommitDetail', () => {
  it("reads a commit's body and its diff stat against its first parent", async () => {
    const detail = await GitService.getCommitDetail(repo, sha('main^1'));
    expect(detail.commit.subject).toBe('a');
    expect(detail.body).toBe('the body');
    expect(detail.stats).toEqual({ additions: 2, deletions: 0, filesChanged: 1 });
  });

  it('has no stat for the root commit', async () => {
    const detail = await GitService.getCommitDetail(repo, sha('main^1^1'));
    expect(detail.commit.subject).toBe('base');
    expect(detail.stats).toEqual({ additions: 0, deletions: 0, filesChanged: 0 });
  });
});

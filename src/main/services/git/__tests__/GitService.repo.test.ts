import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { GitService } from '../GitService';

/**
 * Real git: a bare origin with `main`, cloned as `repo` (the one under test)
 * and as `other` (someone else pushing); and a plain folder. Each test leaves
 * `repo` at origin's main.
 */
let root: string;
let origin: string;
let repo: string;
let other: string;
let plain: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = (cwd: string, message: string) =>
  git(
    cwd,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    message,
  );
/** A commit on origin's `branch` (from main when origin lacks it) that `repo` hasn't fetched. */
const pushElsewhere = (message: string, branch = 'main') => {
  git(other, 'fetch', '-q');
  const known = git(other, 'branch', '-r', '--list', `origin/${branch}`) !== '';
  git(other, 'checkout', '-q', '-B', branch, known ? `origin/${branch}` : 'origin/main');
  commit(other, message);
  git(other, 'push', '-q', 'origin', branch);
};

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-repo-'));
  origin = path.join(root, 'origin.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'clone', '-q', origin, 'other');
  other = path.join(root, 'other');
  git(other, 'checkout', '-q', '-b', 'main');
  commit(other, 'base');
  git(other, 'push', '-q', '-u', 'origin', 'main');
  git(root, 'clone', '-q', origin, 'repo');
  repo = path.join(root, 'repo');
  plain = path.join(root, 'plain');
  fs.mkdirSync(plain);
});

afterEach(() => {
  git(repo, 'checkout', '-q', 'main');
  git(repo, 'fetch', '-q');
  git(repo, 'reset', '-q', '--hard', 'origin/main');
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('GitService.detectRepo and init', () => {
  it("reads a clone's origin and branch, and a plain folder as no repository", async () => {
    expect(await GitService.detectRepo(repo)).toEqual({
      isGitRepo: true,
      remote: origin,
      branch: 'main',
    });
    expect(await GitService.detectRepo(plain)).toEqual({
      isGitRepo: false,
      remote: null,
      branch: null,
    });
  });

  it('makes a plain folder a repository with no remote', async () => {
    const fresh = path.join(root, 'fresh');
    fs.mkdirSync(fresh);
    await GitService.init(fresh);
    expect(await GitService.detectRepo(fresh)).toMatchObject({ isGitRepo: true, remote: null });
  });
});

describe('GitService remote reads', () => {
  it("reads origin's URL, null without a remote or a repository", async () => {
    expect(await GitService.getOriginUrl(repo)).toBe(origin);
    expect(await GitService.getOriginUrl(origin)).toBeNull();
    expect(await GitService.getOriginUrl(plain)).toBeNull();
  });

  it('knows whether a remote-tracking branch holds a commit', async () => {
    expect(await GitService.isOnRemote(repo, git(repo, 'rev-parse', 'HEAD'))).toBe(true);
    commit(repo, 'local');
    expect(await GitService.isOnRemote(repo, git(repo, 'rev-parse', 'HEAD'))).toBe(false);
  });

  it('asks origin whether it has a branch', async () => {
    expect(await GitService.remoteBranchExists(repo, 'main')).toBe(true);
    expect(await GitService.remoteBranchExists(repo, 'nope')).toBe(false);
    expect(await GitService.remoteBranchExists(plain, 'main')).toBe(false);
  });

  it('places a branch locally first, then on origin, null for neither or a bad name', async () => {
    pushElsewhere('remote only', 'remote-only');
    git(repo, 'fetch', '-q');
    expect(await GitService.branchLocation(repo, 'main')).toBe('local');
    expect(await GitService.branchLocation(repo, 'remote-only')).toBe('origin');
    expect(await GitService.branchLocation(repo, 'nope')).toBeNull();
    expect(await GitService.branchLocation(repo, 'bad..name')).toBeNull();
  });
});

describe('GitService.getBranchAheadBehind', () => {
  it('counts against the upstream, and reads no upstream as none', async () => {
    commit(repo, 'ahead');
    expect(await GitService.getBranchAheadBehind(repo, 'main')).toEqual({
      hasUpstream: true,
      ahead: 1,
      behind: 0,
    });
    git(repo, 'branch', '-f', 'lonely');
    expect(await GitService.getBranchAheadBehind(repo, 'lonely')).toEqual({
      hasUpstream: false,
      ahead: 0,
      behind: 0,
    });
  });
});

describe('GitService.push', () => {
  it('pushes the branch to its upstream', async () => {
    commit(repo, 'pushed');
    await GitService.push(repo);
    expect(git(origin, 'rev-parse', 'main')).toBe(git(repo, 'rev-parse', 'HEAD'));
  });

  it('throws a RemoteError naming the push when the remote refuses', async () => {
    pushElsewhere('elsewhere');
    commit(repo, 'diverged');
    await expect(GitService.push(repo)).rejects.toMatchObject({
      name: 'RemoteError',
      message: expect.stringMatching(/^Could not push/),
    });
  });
});

describe('GitService.updateBranchToRemote', () => {
  it("fast-forwards a branch that isn't checked out", async () => {
    git(repo, 'branch', '-f', 'follow', 'origin/main');
    pushElsewhere('new on follow', 'follow');
    await GitService.updateBranchToRemote(repo, 'follow');
    expect(git(repo, 'rev-parse', 'follow')).toBe(git(origin, 'rev-parse', 'follow'));
  });

  it('fast-forwards the checked-out branch in place', async () => {
    pushElsewhere('new on main');
    await GitService.updateBranchToRemote(repo, 'main');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(git(origin, 'rev-parse', 'main'));
  });

  it('refuses a diverged branch', async () => {
    commit(repo, 'mine');
    pushElsewhere('theirs');
    await expect(GitService.updateBranchToRemote(repo, 'main')).rejects.toThrow(
      "Cannot update 'main' from remote — it has diverged from origin/main.",
    );
  });

  it('throws a RemoteError for a branch origin lacks', async () => {
    await expect(GitService.updateBranchToRemote(repo, 'nope')).rejects.toMatchObject({
      name: 'RemoteError',
      message: expect.stringMatching(/^Could not fetch nope from origin/),
    });
  });
});

describe('GitService.getCheckedOutBranches', () => {
  it('maps each checked-out branch to its worktree, and reads no repository as none', async () => {
    const wt = path.join(root, 'wt');
    git(repo, 'worktree', 'add', '-q', '-b', 'side', wt);
    try {
      const out = await GitService.getCheckedOutBranches(repo);
      expect(out.get('main')).toBe(fs.realpathSync(repo));
      expect(out.get('side')).toBe(fs.realpathSync(wt));
    } finally {
      git(repo, 'worktree', 'remove', '--force', wt);
    }
    expect(await GitService.getCheckedOutBranches(plain)).toEqual(new Map());
  });
});

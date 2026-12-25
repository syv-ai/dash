import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fetchAndListBranches, listKnownBranches } from '../gitBranches';

let root: string;
const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
/** An empty commit; `date` pins its committer date, for the listing's newest-first order. */
const commit = (cwd: string, date?: string) =>
  execFileSync(
    'git',
    ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'a'],
    {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: date ? { ...process.env, GIT_COMMITTER_DATE: date } : process.env,
    },
  );

/** Real git: an origin with one commit on main, and its clone (so origin/HEAD exists beside origin/main). */
function cloned(name: string): { origin: string; clone: string } {
  const origin = path.join(root, name, 'origin');
  fs.mkdirSync(origin, { recursive: true });
  git(origin, 'init', '-q', '-b', 'main');
  commit(origin);
  git(path.join(root, name), 'clone', '-q', origin, 'clone');
  return { origin, clone: path.join(root, name, 'clone') };
}

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-branches-'));
});

afterAll(async () => {
  await removeDir(root);
});

describe('fetchAndListBranches', () => {
  it("does not list origin/HEAD, which git shortens to a bare 'origin'", async () => {
    const { clone } = cloned('head');
    const names = (await fetchAndListBranches(clone)).map((b) => b.name);
    expect(names).toEqual(['main']);
  });
});

describe('listKnownBranches', () => {
  it('lists the remote-tracking refs as they are: no fetch, no ref packing', async () => {
    const { origin, clone } = cloned('known');
    git(origin, 'branch', 'pushed-since');
    git(clone, 'branch', 'loose');
    const looseRef = path.join(clone, '.git', 'refs', 'heads', 'loose');
    expect(fs.existsSync(looseRef)).toBe(true);

    const names = (await listKnownBranches(clone)).map((b) => b.name);

    expect(names).toEqual(['main']);
    // `pack-refs --all --prune` would have moved it into packed-refs.
    expect(fs.existsSync(looseRef)).toBe(true);
  });

  it("counts the first branch's ahead/behind, New task's default", async () => {
    const { clone } = cloned('ahead');
    commit(clone);

    const [first] = await listKnownBranches(clone);

    expect(first?.upstream).toEqual({ ahead: 1, behind: 0 });
  });

  it("counts the project's base branch when it is not the newest", async () => {
    const { origin, clone } = cloned('base');
    commit(clone);
    git(origin, 'checkout', '-q', '-b', 'feature');
    commit(origin, '@4102444800 +0000');
    git(clone, 'fetch', '-q');

    const branches = await listKnownBranches(clone, 'origin/main');

    expect(branches.map((b) => b.name)).toEqual(['feature', 'main']);
    expect(branches[1]?.upstream).toEqual({ ahead: 1, behind: 0 });
  });
});

describe('the branches a worktree has', () => {
  const write = (cwd: string, text: string) => {
    fs.writeFileSync(path.join(cwd, 'file.txt'), `${text}\n`);
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-qm', text);
  };
  const stopsAt = (cwd: string, ...args: string[]) =>
    expect(() => git(cwd, ...args)).toThrow(/conflict|could not apply|failed to merge/i);

  /** A repo on `main`, which `topic` conflicts with, and a detached worktree `other` of it. */
  function repoWithTopic(name: string) {
    const repo = path.join(root, name, 'repo');
    fs.mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.name', 't');
    git(repo, 'config', 'user.email', 't@t');
    write(repo, 'base');
    git(repo, 'checkout', '-q', '-b', 'topic');
    write(repo, 'topic');
    git(repo, 'checkout', '-q', 'main');
    write(repo, 'main');
    git(repo, 'branch', 'free');
    const other = path.join(root, name, 'other');
    git(repo, 'worktree', 'add', '-q', '--detach', other);
    return { repo: fs.realpathSync(repo), other: fs.realpathSync(other) };
  }
  const holders = async (repo: string) =>
    Object.fromEntries(
      (await listKnownBranches(repo))
        .filter((b) => b.checkedOut)
        .map((b) => [b.name, b.checkedOutPath]),
    );
  const bisect = (cwd: string) => {
    git(cwd, 'checkout', '-q', 'topic');
    git(cwd, 'bisect', 'start', 'HEAD', 'HEAD~1');
    git(cwd, 'checkout', '-q', '--detach');
  };

  const ways: Record<string, (cwd: string) => void> = {
    'checked out': (cwd) => git(cwd, 'checkout', '-q', 'topic'),
    'in a rebase stopped at a conflict': (cwd) => {
      git(cwd, 'checkout', '-q', 'topic');
      stopsAt(cwd, 'rebase', 'main');
    },
    'in a rebase that applies patches': (cwd) => {
      git(cwd, 'checkout', '-q', 'topic');
      stopsAt(cwd, 'rebase', '--apply', 'main');
    },
    'in a bisect': bisect,
  };
  it.each(Object.entries(ways))('marks one %s, which git refuses elsewhere', async (way, take) => {
    const { repo, other } = repoWithTopic(way);
    take(other);

    expect(await holders(repo)).toEqual({ main: repo, topic: other });
    const add = (branch: string) =>
      git(repo, 'worktree', 'add', '-q', path.join(root, way, branch), branch);
    expect(() => add('topic')).toThrow(/already (checked out|used by worktree)/);
    add('free');
  });

  it('marks each branch a rebase moves with the one it is on', async () => {
    const { repo, other } = repoWithTopic('update-refs');
    git(other, 'checkout', '-q', '-b', 'on-top', 'topic');
    write(other, 'on top');
    stopsAt(other, 'rebase', '--update-refs', 'main');

    expect(await holders(repo)).toEqual({ main: repo, topic: other, 'on-top': other });
  });

  it("marks the one the project's own checkout bisects, listed from another worktree", async () => {
    const { repo, other } = repoWithTopic('own');
    bisect(repo);

    expect(await holders(other)).toEqual({ topic: repo });
  });

  it("still marks them with a stray file among git's worktree folders", async () => {
    const { repo, other } = repoWithTopic('stray');
    bisect(other);
    fs.writeFileSync(path.join(repo, '.git', 'worktrees', '.DS_Store'), '');

    expect(await holders(repo)).toEqual({ main: repo, topic: other });
  });

  it('still marks the others with one worktree of them half removed', async () => {
    const { repo, other } = repoWithTopic('half');
    bisect(other);
    const half = path.join(repo, '.git', 'worktrees', 'half', 'rebase-merge');
    fs.mkdirSync(half, { recursive: true });
    fs.writeFileSync(path.join(half, 'head-name'), 'refs/heads/gone');

    expect(await holders(repo)).toEqual({ main: repo, topic: other });
  });
});

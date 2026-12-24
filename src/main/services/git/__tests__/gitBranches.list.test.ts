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

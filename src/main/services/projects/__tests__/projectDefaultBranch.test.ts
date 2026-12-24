import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { declaredDefaultBranch, projectDefaultBranch } from '../projectDefaultBranch';

let root: string;
let clone: string;
const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const configure = (taskDefaults: object | null) => {
  const dir = path.join(clone, '.dash');
  if (!taskDefaults) return fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ taskDefaults }));
};

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-default-branch-')));
  const upstream = path.join(root, 'upstream');
  fs.mkdirSync(upstream);
  run(upstream, 'init', '-q', '-b', 'trunk');
  run(upstream, 'commit', '-q', '--allow-empty', '-m', 'one');
  run(upstream, 'branch', 'develop');
  // A newer commit on another branch: the old "most recent first" pick would land here.
  run(upstream, 'checkout', '-q', '-b', 'newest');
  run(upstream, 'commit', '-q', '--allow-empty', '-m', 'two');
  run(upstream, 'checkout', '-q', 'trunk');
  run(root, 'clone', '-q', upstream, 'clone');
  clone = path.join(root, 'clone');
  run(clone, 'checkout', '-q', '-b', 'feature');
});

afterAll(() => removeDir(root));

beforeEach(() => {
  configure(null);
  run(clone, 'remote', 'set-head', 'origin', 'trunk');
  run(clone, 'checkout', '-q', 'feature');
});

describe('projectDefaultBranch', () => {
  it("is origin's HEAD branch, read locally, over the checked-out one", async () => {
    expect(await projectDefaultBranch(clone)).toEqual({ name: 'trunk', ref: 'origin/trunk' });
  });

  it('is the checked-out branch when origin has no HEAD recorded', async () => {
    run(clone, 'remote', 'set-head', 'origin', '-d');
    expect(await projectDefaultBranch(clone)).toEqual({ name: 'feature', ref: 'feature' });
  });

  it("is the project's configured base ref, a remote one or a local one", async () => {
    configure({ baseRef: 'origin/develop' });
    expect(await projectDefaultBranch(clone)).toEqual({ name: 'develop', ref: 'origin/develop' });
    configure({ baseRef: 'develop' });
    expect(await projectDefaultBranch(clone)).toEqual({ name: 'develop', ref: 'develop' });
  });

  it('is none on a detached HEAD with no origin HEAD and nothing configured', async () => {
    run(clone, 'remote', 'set-head', 'origin', '-d');
    run(clone, 'checkout', '-q', '--detach');
    expect(await projectDefaultBranch(clone)).toBeNull();
  });
});

describe('declaredDefaultBranch', () => {
  it("is the configured base ref, else origin's HEAD branch", async () => {
    expect(await declaredDefaultBranch(clone)).toEqual({ name: 'trunk', ref: 'origin/trunk' });
    configure({ baseRef: 'develop' });
    expect(await declaredDefaultBranch(clone)).toEqual({ name: 'develop', ref: 'develop' });
  });

  it('is none when the project names none, so the checked-out branch keeps its PRs', async () => {
    run(clone, 'remote', 'set-head', 'origin', '-d');
    expect(await declaredDefaultBranch(clone)).toBeNull();
  });
});

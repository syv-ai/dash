import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  gitPresenceWatchCount,
  startGitPresenceWatches,
  stopGitPresenceWatches,
  syncGitPresenceWatches,
} from '../gitPresenceWatch';

let root: string;
let heard: string[];

const project = (id: string, archivedAt: string | null = null) => {
  const dir = path.join(root, id);
  fs.mkdirSync(dir, { recursive: true });
  return { id, path: dir, archivedAt };
};

const start = (projects: ReturnType<typeof project>[]) =>
  startGitPresenceWatches(projects, (id) => heard.push(id));

/** Longer than the debounce: a change that was going to be told has been. */
const quiet = () => new Promise((r) => setTimeout(r, 900));

/** Make and remove `.git` in `dir` until `id` is heard: a watch just armed can miss the first event. */
async function toggleGitUntilHeard(id: string, dir: string): Promise<void> {
  const dotGit = path.join(dir, '.git');
  const begun = Date.now();
  while (!heard.includes(id)) {
    if (Date.now() - begun > 15_000) throw new Error('timed out');
    if (fs.existsSync(dotGit)) fs.rmSync(dotGit, { recursive: true });
    else fs.mkdirSync(dotGit);
    await quiet();
  }
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-git-presence-watch-')));
  heard = [];
});

afterEach(() => {
  stopGitPresenceWatches();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('the git presence watches', { timeout: 20_000 }, () => {
  it('watches nothing until started', () => {
    syncGitPresenceWatches([project('early')]);
    expect(gitPresenceWatchCount()).toBe(0);
  });

  it('watches every unarchived project, and none archived', () => {
    start([project('a'), project('b'), project('old', 'then')]);
    expect(gitPresenceWatchCount()).toBe(2);
  });

  it('tells the handler when a project folder gains or loses .git', async () => {
    const a = project('a');
    start([a]);
    await toggleGitUntilHeard('a', a.path);
    expect([...new Set(heard)]).toEqual(['a']);
  });

  it('ignores anything else in the folder', async () => {
    const a = project('a');
    start([a]);
    fs.writeFileSync(path.join(a.path, 'README.md'), 'x');
    fs.mkdirSync(path.join(a.path, 'src'));
    await quiet();
    expect(heard).toEqual([]);
  });

  it('stops watching a project no longer listed, or archived', async () => {
    const a = project('a');
    const b = project('b');
    start([a, b]);
    syncGitPresenceWatches([{ ...b, archivedAt: 'now' }]);
    expect(gitPresenceWatchCount()).toBe(0);
    fs.mkdirSync(path.join(a.path, '.git'));
    await quiet();
    expect(heard).toEqual([]);
  });

  it('follows a project to its new folder', async () => {
    const a = project('a');
    start([a]);
    const moved = { ...a, path: path.join(root, 'moved') };
    fs.mkdirSync(moved.path);
    syncGitPresenceWatches([moved]);
    expect(gitPresenceWatchCount()).toBe(1);
    fs.mkdirSync(path.join(a.path, '.git'));
    await quiet();
    expect(heard).toEqual([]);
    await toggleGitUntilHeard('a', moved.path);
  });

  it('skips a missing folder, and watches it from a later sync once it exists', () => {
    const gone = { id: 'gone', path: path.join(root, 'gone'), archivedAt: null };
    start([gone]);
    expect(gitPresenceWatchCount()).toBe(0);
    fs.mkdirSync(gone.path);
    syncGitPresenceWatches([gone]);
    expect(gitPresenceWatchCount()).toBe(1);
  });

  it('closes every watch at stop, and a later sync opens none', async () => {
    const a = project('a');
    start([a]);
    stopGitPresenceWatches();
    expect(gitPresenceWatchCount()).toBe(0);
    syncGitPresenceWatches([a]);
    expect(gitPresenceWatchCount()).toBe(0);
    fs.mkdirSync(path.join(a.path, '.git'));
    await quiet();
    expect(heard).toEqual([]);
  });
});

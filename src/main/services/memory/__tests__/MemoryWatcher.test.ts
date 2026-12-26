import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { removeDir } from '@shared/__tests__/helpers/removeDir';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MemoryWatcher, type WatchedProject } from '../MemoryWatcher';
import { newMemoryCount, resolveMemoryDir } from '../projectMemory';

let tmp: string;
let seen: string[];
let watcher: MemoryWatcher;
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR;

async function waitFor(check: () => boolean, ms = 15_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 25));
  }
}

/**
 * Repeat `act` until the watcher reports a change. A watch just started can
 * miss the first event (macOS starts its FSEvents stream asynchronously), and
 * under a loaded test run that window grows.
 */
async function untilSeen(act: () => void | Promise<void>, ms = 15_000): Promise<void> {
  const start = Date.now();
  while (seen.length === 0) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await act();
    // Longer than the watcher's debounce, which each repeat would otherwise restart.
    await new Promise((r) => setTimeout(r, 1000));
  }
}

const writeUntilSeen = (file: string) =>
  untilSeen(() => fs.writeFileSync(file, String(Date.now())));

/** Start watching, recording each project that hears a change in `seen`. */
const watch = (projects: WatchedProject[]) => watcher.start(projects);

const quiet = () => new Promise((r) => setTimeout(r, 600));

/** A plain (non-git) project folder, and the memory folder Claude would give it. */
async function project(name: string): Promise<WatchedProject & { dir: string }> {
  const p = path.join(tmp, name);
  fs.mkdirSync(p);
  return {
    id: name,
    path: p,
    isGitRepo: false,
    dir: await resolveMemoryDir({ id: name, path: p }),
  };
}

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-memwatch-')));
  process.env.CLAUDE_CONFIG_DIR = path.join(tmp, 'claude');
  fs.mkdirSync(path.join(tmp, 'claude'), { recursive: true });
  seen = [];
  watcher = new MemoryWatcher({ notify: (id) => seen.push(id) });
});

afterEach(async () => {
  watcher.dispose();
  if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = originalConfigDir;
  await removeDir(tmp);
});

// FSEvents can lag by seconds while the full suite loads the machine.
describe('MemoryWatcher', { timeout: 20_000 }, () => {
  it('notifies the project whose memory was written, of all the watched ones', async () => {
    const a = await project('a');
    const b = await project('b');
    fs.mkdirSync(a.dir, { recursive: true });
    fs.mkdirSync(b.dir, { recursive: true });
    await watch([a, b]);
    // FSEvents may still report the folders made just before the watch
    // started; let that pass before writing.
    await quiet();
    seen.length = 0;
    await writeUntilSeen(path.join(b.dir, 'x.md'));
    await quiet();
    // Which project hears it, not how often: the retries can each be heard.
    expect([...new Set(seen)]).toEqual(['b']);
  });

  it('picks up a memory folder created after the watch started', async () => {
    const a = await project('a');
    await watch([a]);
    // Create the folder until the ancestor's watch (on the config dir: nothing
    // below it exists yet) sees it appear. Each try starts over from the config
    // dir, the one folder that watch can see change.
    const projectsDir = path.join(tmp, 'claude', 'projects');
    await untilSeen(async () => {
      await removeDir(projectsDir);
      fs.mkdirSync(a.dir, { recursive: true });
    });
    await quiet();
    seen.length = 0;
    await writeUntilSeen(path.join(a.dir, 'late.md'));
    expect(seen[0]).toBe('a');
  });

  it('keeps notifying after the memory folder is deleted and recreated', async () => {
    const a = await project('a');
    fs.mkdirSync(a.dir, { recursive: true });
    await watch([a]);
    await writeUntilSeen(path.join(a.dir, 'before.md'));
    await quiet();
    seen.length = 0;
    fs.rmSync(a.dir, { recursive: true });
    // Windows frees the name once the watch lets go of the old folder.
    await vi.waitFor(() => fs.mkdirSync(a.dir));
    await waitFor(() => seen.length > 0);
    seen.length = 0;
    await writeUntilSeen(path.join(a.dir, 'after.md'));
    expect(seen[0]).toBe('a');
  });

  it('ignores transcript writes while memory/ does not exist yet', async () => {
    const a = await project('a');
    const transcripts = path.dirname(a.dir);
    fs.mkdirSync(transcripts, { recursive: true });
    await watch([a]);
    fs.writeFileSync(path.join(transcripts, 'session.jsonl'), '{}\n');
    fs.appendFileSync(path.join(transcripts, 'session.jsonl'), '{}\n');
    await quiet();
    expect(seen).toEqual([]);
  });

  it('stops watching a project once it is no longer listed', async () => {
    const a = await project('a');
    const b = await project('b');
    fs.mkdirSync(a.dir, { recursive: true });
    await watch([a, b]);
    await watcher.sync([b]);
    expect(watcher.watchedDir('a')).toBeUndefined();
    expect(watcher.watchedDir('b')).toBe(b.dir);
    fs.writeFileSync(path.join(a.dir, 'gone.md'), 'x');
    await quiet();
    expect(seen).toEqual([]);
  });
  it('watches nothing until started, so a project saved early opens no watch', async () => {
    const a = await project('a');
    await watcher.sync([a]);
    expect(watcher.watchedDir('a')).toBeUndefined();
  });

  it('follows the memory folder to a new repository root under the same project path', async () => {
    // A project in a subfolder of a repository keeps its memory at the repository's root…
    const repo = path.join(tmp, 'repo');
    const sub = path.join(repo, 'sub');
    fs.mkdirSync(sub, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repo });
    const p = { id: 'sub', path: sub, isGitRepo: false };
    await watch([p]);
    const before = watcher.watchedDir('sub');
    expect(before).toBe(await resolveMemoryDir({ ...p, path: repo }));
    // …until it becomes a repository of its own (its save, with the flag flipped, re-syncs).
    execFileSync('git', ['init', '-q'], { cwd: sub });
    await watcher.sync([{ ...p, isGitRepo: true }]);
    expect(watcher.watchedDir('sub')).toBe(await resolveMemoryDir(p));
    expect(watcher.watchedDir('sub')).not.toBe(before);
  });

  it('resolves a project again only when its path or its git changed', async () => {
    const resolved: string[] = [];
    watcher.dispose();
    watcher = new MemoryWatcher({
      notify: (id) => seen.push(id),
      resolveMemoryDir: (project) => {
        resolved.push(project.path);
        return resolveMemoryDir(project);
      },
    });
    const a = await project('a');
    const b = await project('b');
    await watch([a, b]);
    await watcher.sync([a, b]);
    await watcher.sync([a, b]);
    expect(resolved).toEqual([a.path, b.path]);
    await watcher.sync([{ ...a, isGitRepo: true }, b]);
    expect(resolved).toEqual([a.path, b.path, a.path]);
  });

  it('closes the watch of a project whose new path cannot be resolved', async () => {
    const a = await project('a');
    fs.mkdirSync(a.dir, { recursive: true });
    watcher.dispose();
    const unreadable = path.join(tmp, 'unreadable');
    watcher = new MemoryWatcher({
      notify: (id) => seen.push(id),
      resolveMemoryDir: async (project) => {
        if (project.path === unreadable) throw new Error('git failed');
        return resolveMemoryDir(project);
      },
    });
    await watch([a]);
    await watcher.sync([{ ...a, path: unreadable }]);
    expect(watcher.watchedDir('a')).toBeUndefined();
    expect(watcher.watchCount()).toBe(0);
    fs.writeFileSync(path.join(a.dir, 'old-folder.md'), 'x');
    await quiet();
    expect(seen).toEqual([]);
  });

  it('counts the projects watched', async () => {
    const a = await project('a');
    const b = await project('b');
    await watch([a, b]);
    expect(watcher.watchCount()).toBe(2);
    await watcher.sync([b]);
    expect(watcher.watchCount()).toBe(1);
  });

  it('opens no watch when stopped while a memory folder resolves', async () => {
    const a = await project('a');
    const started = watch([a]);
    watcher.dispose();
    await started;
    expect(watcher.watchCount()).toBe(0);
    expect(watcher.watchedDir('a')).toBeUndefined();
  });

  it('closes every watch at stop, and a later sync opens none', async () => {
    const a = await project('a');
    fs.mkdirSync(a.dir, { recursive: true });
    await watch([a]);
    watcher.dispose();
    expect(watcher.watchCount()).toBe(0);
    await watcher.sync([a]);
    expect(watcher.watchCount()).toBe(0);
    fs.writeFileSync(path.join(a.dir, 'after-stop.md'), 'x');
    await quiet();
    expect(seen).toEqual([]);
  });
});

describe('newMemoryCount', () => {
  it('counts the memories changed since the last look, and none for a missing folder', async () => {
    const a = await project('a');
    expect(await newMemoryCount(a.dir, () => 0)).toBe(0);
    fs.mkdirSync(a.dir, { recursive: true });
    fs.writeFileSync(path.join(a.dir, 'old.md'), 'x');
    fs.writeFileSync(path.join(a.dir, 'new.md'), 'x');
    fs.writeFileSync(path.join(a.dir, 'MEMORY.md'), 'x');
    const t = Date.now() / 1000;
    fs.utimesSync(path.join(a.dir, 'old.md'), t - 100, t - 100);
    expect(await newMemoryCount(a.dir, () => Date.now() - 50_000)).toBe(1);
    expect(await newMemoryCount(a.dir, () => null)).toBe(0);
  });
});

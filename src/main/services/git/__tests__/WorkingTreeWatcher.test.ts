import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'events';
import * as os from 'os';

// A fake fs.watch: the test fires events by hand, and fake timers drive the
// debounce. The watched folder is a real one, so `existsSync` finds it.
type Listener = (eventType: string, filename: string | null) => void;
const watches: {
  dir: string;
  recursive: boolean;
  listener: Listener;
  watcher: EventEmitter & { close: () => void };
}[] = [];

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs')>();
  return {
    ...actual,
    watch: vi.fn((dir: string, opts: { recursive?: boolean }, listener: Listener) => {
      const watcher = Object.assign(new EventEmitter(), { close: vi.fn() });
      watches.push({ dir, recursive: !!opts.recursive, listener, watcher });
      return watcher;
    }),
  };
});

const broadcast = vi.fn();
vi.mock('@main/utils/broadcast', () => ({ broadcast: (...a: unknown[]) => broadcast(...a) }));

const notify = vi.fn<(cwd: string) => void>();
let watcher: WorkingTreeWatcher;

import {
  WORKING_TREE_DEBOUNCE_MS,
  WorkingTreeWatcher,
  isUnwatchedPath,
} from '../WorkingTreeWatcher';

const cwd = os.tmpdir();
// The tree's own watches; on Linux each also has a plain one on the folder, for its removal.
const treeWatches = () => watches.filter((w) => w.recursive);

beforeEach(() => {
  watches.length = 0;
  broadcast.mockClear();
  notify.mockClear();
  watcher = new WorkingTreeWatcher({ notify });
  vi.useFakeTimers();
});

afterEach(() => {
  watcher.dispose();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTime(WORKING_TREE_DEBOUNCE_MS);

describe('WorkingTreeWatcher', () => {
  it('watches the whole tree and reports a folder moved or deleted out of it', () => {
    watcher.watch(cwd);
    expect(treeWatches()).toHaveLength(1);
    // FSEvents reports `mv dir out` and `rm -rf dir` as renames of the paths.
    watches[0]!.listener('rename', 'smoke-review/shots-truncate');
    settle();
    expect(notify).toHaveBeenCalledExactlyOnceWith(cwd);
  });

  it("ignores git's own bookkeeping, which every status poll may touch", () => {
    watcher.watch(cwd);
    const { listener } = watches[0]!;
    listener('change', '.git/index');
    listener('rename', '.git/index.lock');
    listener('change', '.git');
    settle();
    expect(notify).not.toHaveBeenCalled();
    listener('change', '.github/workflows/ci.yml');
    settle();
    expect(notify).toHaveBeenCalledOnce();
  });

  it("skips churn the tree has no use for: node_modules and the tasks' worktrees", () => {
    expect(isUnwatchedPath('node_modules/react/index.js')).toBe(true);
    expect(isUnwatchedPath('packages/app/node_modules/.vite/deps.js')).toBe(true);
    expect(isUnwatchedPath('.claude/worktrees/task-1/src/a.ts')).toBe(true);
    // The folders themselves coming or going are rows in the tree.
    expect(isUnwatchedPath('node_modules')).toBe(false);
    expect(isUnwatchedPath('.claude/worktrees/task-1')).toBe(false);
    expect(isUnwatchedPath('.claude/settings.local.json')).toBe(false);
    expect(isUnwatchedPath('.gitignore')).toBe(false);
    expect(isUnwatchedPath('src/node_modules.ts')).toBe(false);
  });

  it('counts a nameless event as a change', () => {
    watcher.watch(cwd);
    watches[0]!.listener('rename', null);
    settle();
    expect(notify).toHaveBeenCalledOnce();
  });

  // Who holds it is counted once, per page, in `senderWatches`.
  it('watches a folder once, and its unwatch closes it', () => {
    watcher.watch(cwd);
    watcher.watch(cwd);
    expect(treeWatches()).toHaveLength(1);
    watcher.unwatch(cwd);
    expect(watches[0]!.watcher.close).toHaveBeenCalled();
    watches[0]!.listener('rename', 'a');
    settle();
    expect(notify).not.toHaveBeenCalled();
  });

  it('watches nothing once disposed, so a hold during quit opens no watch', () => {
    watcher.dispose();
    watcher.watch(cwd);
    expect(watcher.watchCount()).toBe(0);
    expect(treeWatches()).toHaveLength(0);
  });

  it('counts the folders watched, and closes every one at stop', () => {
    watcher.watch(cwd);
    watcher.watch(process.cwd());
    expect(watcher.watchCount()).toBe(2);
    watcher.dispose();
    expect(watcher.watchCount()).toBe(0);
    for (const w of treeWatches()) expect(w.watcher.close).toHaveBeenCalled();
    treeWatches()[0]!.listener('rename', 'a');
    settle();
    expect(notify).not.toHaveBeenCalled();
  });

  it('tells every window by default', () => {
    const app = new WorkingTreeWatcher();
    app.watch(cwd);
    treeWatches()[0]!.listener('rename', 'a');
    settle();
    app.dispose();
    expect(broadcast).toHaveBeenCalledExactlyOnceWith('editor:treeChanged', { cwd });
  });
});

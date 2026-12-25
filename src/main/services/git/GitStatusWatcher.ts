import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { broadcast } from '@main/utils/broadcast';
import { watchDir } from '@main/utils/watchDir';
import { hasGit } from './gitPresence';

const DEBOUNCE_MS = 500;

/** Only these git internals need watching to detect status changes: the
 *  checkout's own (a worktree's are in its private git dir), and FETCH_HEAD,
 *  which a fetch writes there too, for ahead/behind. */
const GIT_WATCH_FILES = [
  'index',
  'HEAD',
  'MERGE_HEAD',
  'REBASE_HEAD',
  'CHERRY_PICK_HEAD',
  'FETCH_HEAD',
];
/** And in the repository's common dir: the refs every worktree shares, once packed. */
const COMMON_WATCH_FILES = ['packed-refs'];

/**
 * The git dirs behind a checkout at `cwd`. In a linked worktree `.git` is a
 * file pointing at its private dir (index, HEAD, FETCH_HEAD), whose `commondir`
 * names the shared one (refs, packed-refs); a main checkout's `.git` is both.
 */
export function resolveGitDirs(cwd: string): { gitDir: string; commonDir: string } {
  const dotGit = path.join(cwd, '.git');
  let gitDir = dotGit;
  try {
    if (fs.statSync(dotGit).isFile()) {
      const target = /^gitdir:\s*(\S.*)/m.exec(fs.readFileSync(dotGit, 'utf8'))?.[1]?.trimEnd();
      if (target) gitDir = path.resolve(cwd, target);
    }
  } catch (err) {
    // No .git yet, or unreadable: watch where it would be.
    caught('gitStatusWatcher.gitDirs', err);
  }
  let commonDir = gitDir;
  try {
    commonDir = path.resolve(
      gitDir,
      fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim(),
    );
  } catch {
    // A main checkout's git dir is its own common dir.
  }
  return { gitDir, commonDir };
}

/** What the watcher needs outside itself. */
export interface GitStatusWatcherDeps {
  /** Tells the renderer the checkout's git status may have changed. */
  notify?: (id: string) => void;
}

/**
 * Each checkout's git internals, watched by id while a page holds them: a
 * change sends `git:statusChanged` to every window.
 *
 * @internal exported for its tests; the app uses `gitStatusWatcher`.
 */
export class GitStatusWatcher {
  // Each id's closer. An id is a task's, whose folder never changes while Dash runs, so a
  // later watch of the same id is the same folder.
  private readonly entries = new Map<string, () => void>();
  private readonly notify: NonNullable<GitStatusWatcherDeps['notify']>;
  // Set at quit: a page's hold can still arrive while Dash quits, and must open nothing.
  private closed = false;

  constructor(deps: GitStatusWatcherDeps = {}) {
    this.notify = deps.notify ?? ((id) => broadcast('git:statusChanged', { id }));
  }

  /** How many folders' git internals are watched (the dev memory log). */
  watchCount(): number {
    return this.entries.size;
  }

  /** Watch a directory's .git internals. */
  watch(id: string, cwd: string): void {
    // A plain folder has no git to watch (the project's git presence watch
    // tells the renderer if it gains one).
    if (this.closed || this.entries.has(id) || !hasGit(cwd)) return;

    const { gitDir, commonDir } = resolveGitDirs(cwd);
    const onChange = () => this.notify(id);

    // Watch the git dir, not its files: git writes atomically (tmp → rename), and a
    // per-file watcher on macOS follows the old inode. It also sees files created
    // later (MERGE_HEAD). watchDir swallows the dir vanishing.
    const watch = (dir: string, names: string[]) =>
      watchDir(dir, {
        filter: (filename) => names.includes(filename),
        debounceMs: DEBOUNCE_MS,
        onChange,
      });

    const shared = commonDir === gitDir;
    let closers: (() => void)[];
    try {
      closers = [
        watch(gitDir, shared ? [...GIT_WATCH_FILES, ...COMMON_WATCH_FILES] : GIT_WATCH_FILES),
      ];
    } catch (err) {
      // The git dir a worktree's .git names is gone (pruned): there is nothing
      // to watch, so the hold is let go and a later one tries again.
      caught('gitStatusWatcher.watch', err);
      return;
    }
    if (!shared) {
      try {
        closers.push(watch(commonDir, COMMON_WATCH_FILES));
      } catch (err) {
        // The checkout's own dir is watched; the shared one only adds packed refs.
        caught('gitStatusWatcher.watchShared', err);
      }
    }
    this.entries.set(id, () => closers.forEach((close) => close()));
  }

  /** Whether `id`'s git internals are watched (a plain folder's never are). */
  isWatched(id: string): boolean {
    return this.entries.has(id);
  }

  /** Stop watching a directory. */
  unwatch(id: string): void {
    this.entries.get(id)?.();
    this.entries.delete(id);
  }

  /** Stop every watch, and open none from here on (quit). */
  dispose(): void {
    this.closed = true;
    for (const id of [...this.entries.keys()]) this.unwatch(id);
  }
}

export const gitStatusWatcher = new GitStatusWatcher();

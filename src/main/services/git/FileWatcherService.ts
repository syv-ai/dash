import * as fs from 'fs';
import * as path from 'path';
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

interface WatcherEntry {
  close: () => void;
  cwd: string;
}

const entries = new Map<string, WatcherEntry>();

/** How many folders' git internals are watched (the dev memory log). */
export function gitWatchCount(): number {
  return entries.size;
}

/** Watch a directory's .git internals; sends 'git:statusChanged' to every window on a change. */
export function watchGitStatus(id: string, cwd: string): void {
  // A plain folder has no git to watch (the project's git presence watch
  // tells the renderer if it gains one).
  if (entries.has(id) || !hasGit(cwd)) return;

  const { gitDir, commonDir } = resolveGitDirs(cwd);
  const onChange = () => notifyRenderers(id);

  // Watch the git dir, not its files: git writes atomically (tmp → rename), and a
  // per-file watcher on macOS follows the old inode. It also sees files created
  // later (MERGE_HEAD). watchDir swallows the dir vanishing.
  const watch = (dir: string, names: string[]) =>
    watchDir(dir, {
      filter: (filename) => names.includes(filename),
      debounceMs: DEBOUNCE_MS,
      onChange,
    });

  if (commonDir === gitDir) {
    const close = watch(gitDir, [...GIT_WATCH_FILES, ...COMMON_WATCH_FILES]);
    entries.set(id, { close, cwd });
    return;
  }
  const closers = [watch(gitDir, GIT_WATCH_FILES)];
  try {
    closers.push(watch(commonDir, COMMON_WATCH_FILES));
  } catch {
    // The checkout's own dir is watched; the shared one only adds packed refs.
  }
  entries.set(id, { close: () => closers.forEach((close) => close()), cwd });
}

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
      const match = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (match) gitDir = path.resolve(cwd, match[1]!);
    }
  } catch {
    // No .git yet, or unreadable: watch where it would be.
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

/** Whether `id`'s git internals are watched (a plain folder's never are). */
export function isGitStatusWatched(id: string): boolean {
  return entries.has(id);
}

/** Stop watching a directory. */
export function unwatchGitStatus(id: string): void {
  const entry = entries.get(id);
  if (!entry) return;
  entry.close();
  entries.delete(id);
}

/** Stop all watchers (on app quit). */
export function stopGitStatusWatches(): void {
  for (const [id] of entries) {
    unwatchGitStatus(id);
  }
}

function notifyRenderers(id: string): void {
  broadcast('git:statusChanged', { id });
}

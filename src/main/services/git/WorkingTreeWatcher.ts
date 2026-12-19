import { broadcast } from '@main/utils/broadcast';
import { watchFolder } from '@main/utils/watchFolder';

/** Quiet time after the last file event before the tree is told: a checkout
 *  or an install is one refresh, not hundreds. */
export const WORKING_TREE_DEBOUNCE_MS = 300;

/**
 * Paths whose churn says nothing the tree needs (cf. VS Code's
 * `files.watcherExclude`): `.git`, and what's beneath any `node_modules` or a
 * task's worktree inside a main checkout. Those folders coming or going still count.
 */
export function isUnwatchedPath(relPath: string): boolean {
  const parts = relPath.split(/[\\/]/);
  const modules = parts.indexOf('node_modules');
  return (
    parts[0] === '.git' ||
    (modules >= 0 && modules < parts.length - 1) ||
    (parts[0] === '.claude' && parts[1] === 'worktrees' && parts.length > 3)
  );
}

/** What the watcher needs outside itself. */
export interface WorkingTreeWatcherDeps {
  /** Tells the renderer something under the folder was created, deleted or renamed. */
  notify?: (cwd: string) => void;
}

/**
 * Tells the all-files tree (`editor:treeChanged`) when anything under a
 * folder is created, deleted or renamed: git's own signals say nothing about
 * untracked or ignored files. One watch per folder, held per page (`senderWatches`).
 *
 * @internal exported for its tests; the app uses `workingTreeWatcher`.
 */
export class WorkingTreeWatcher {
  private readonly watches = new Map<string, () => void>();
  private readonly notify: NonNullable<WorkingTreeWatcherDeps['notify']>;
  // Set at quit: a page's hold can still arrive while Dash quits, and must open nothing.
  private closed = false;

  constructor(deps: WorkingTreeWatcherDeps = {}) {
    this.notify = deps.notify ?? ((cwd) => broadcast('editor:treeChanged', { cwd }));
  }

  /** How many working trees are watched (the dev memory log). */
  watchCount(): number {
    return this.watches.size;
  }

  /** Watch everything under `cwd`. */
  watch(cwd: string): void {
    if (this.closed || this.watches.has(cwd)) return;
    const close = watchFolder(cwd, {
      debounceMs: WORKING_TREE_DEBOUNCE_MS,
      ignore: isUnwatchedPath,
      onChange: () => this.notify(cwd),
    });
    this.watches.set(cwd, close);
  }

  unwatch(cwd: string): void {
    this.watches.get(cwd)?.();
    this.watches.delete(cwd);
  }

  /** Close every watch, and open none from here on (quit). */
  dispose(): void {
    this.closed = true;
    for (const close of this.watches.values()) close();
    this.watches.clear();
  }
}

export const workingTreeWatcher = new WorkingTreeWatcher();

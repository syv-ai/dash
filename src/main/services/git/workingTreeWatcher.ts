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

const watches = new Map<string, () => void>();

/** How many working trees are watched (the dev memory log). */
export function workingTreeWatchCount(): number {
  return watches.size;
}

/**
 * Tell the all-files tree (`editor:treeChanged`) when anything under `cwd` is
 * created, deleted or renamed: git's own signals say nothing about untracked or
 * ignored files. One watch per folder, held per page (`senderWatches`).
 */
export function watchWorkingTree(cwd: string): void {
  if (watches.has(cwd)) return;
  const close = watchFolder(cwd, {
    debounceMs: WORKING_TREE_DEBOUNCE_MS,
    ignore: isUnwatchedPath,
    onChange: () => broadcast('editor:treeChanged', { cwd }),
  });
  watches.set(cwd, close);
}

export function unwatchWorkingTree(cwd: string): void {
  watches.get(cwd)?.();
  watches.delete(cwd);
}

/** Close every watch (quit). */
export function stopWorkingTreeWatches(): void {
  for (const close of watches.values()) close();
  watches.clear();
}

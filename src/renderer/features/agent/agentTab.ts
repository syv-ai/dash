/*
 * The task sidebar's Agent tab: the session's scratchpad, and the project's
 * auto memory (shared by every worktree, memory's `MemoryPane`) with the
 * repo's CLAUDE.md files.
 */

import type { Task } from '@shared/types';
import type { TaskScratchpad } from '@shared/agent';
import { tildePath } from '@renderer/lib';
import { treeOrder } from '@renderer/features/files';

/** The Agent tab's panes with a search box, each keeping its own query. */
export type SearchedPane = 'scratchpad' | 'memory';
/** The Agent tab's panes; Window is there with the Context tab setting on. */
export type AgentPane = SearchedPane | 'window';

/** The tab's panes, in order, by the Context tab setting. */
export const agentPanes = (contextTab: boolean): readonly AgentPane[] =>
  contextTab ? ['scratchpad', 'memory', 'window'] : ['scratchpad', 'memory'];

/**
 * The Scratchpad pane's first line and its tooltip: whose folder it is and when
 * it goes. A job's `tmp/` goes with the job, but a restart moves its files to
 * the next one's, so they go when the task is deleted. The session's own scratchpad,
 * used only while the task has no job, lives in the system temp folder.
 */
export function scratchpadScope(
  task: Pick<Task, 'name' | 'useWorktree'>,
  scratchpad: Pick<TaskScratchpad, 'dir' | 'jobId'>,
  home: string,
): { text: string; tooltip: string } {
  const dir = tildePath(scratchpad.dir, home);
  const elsewhere = "Files Claude saves anywhere else, even in another job's folder, don't show.";
  if (scratchpad.jobId) {
    const deleted = task.useWorktree
      ? 'when the task is deleted'
      : 'when the task is deleted (the main checkout stays)';
    return {
      text: `Kept with the task · job ${scratchpad.jobId}`,
      tooltip: `Claude Code's scratch folder for ${task.name}'s session, ${dir}. Its files stay while the task sleeps, move along when its session restarts, and go ${deleted}. ${elsewhere}`,
    };
  }
  return {
    text: `In the system temp folder · ${task.name}'s session`,
    tooltip: `Claude Code's scratchpad for ${task.name}'s last session, ${dir}. ${task.name} has no background job now, so this is the session's own folder, kept in the system temp folder rather than with the task. ${elsewhere}`,
  };
}

/** The instruction files Claude Code loads as memory, in the order it reads
 *  them within a folder (code.claude.com/docs/en/memory). */
const INSTRUCTION_NAMES = ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'];
/** Nested task worktrees are other checkouts, not this one's files. */
const WORKTREES = /(^|\/)\.claude\/worktrees\//;

/** `path`'s folder and its rank there, when it is an instruction file. */
function instructionAt(path: string): { folder: string; rank: number } | null {
  // `.claude/CLAUDE.md` also ends in `/CLAUDE.md`: the longer name first.
  const byLength = [...INSTRUCTION_NAMES.entries()].sort(([, a], [, b]) => b.length - a.length);
  for (const [rank, name] of byLength) {
    if (path === name) return { folder: '', rank };
    if (path.endsWith(`/${name}`)) return { folder: path.slice(0, -name.length - 1), rank };
  }
  return null;
}

/** The repo's CLAUDE.md files among `paths`: the root's first, then by folder. */
export function instructionFiles(paths: readonly string[]): string[] {
  const found = paths.flatMap((path) => {
    const at = WORKTREES.test(path) ? null : instructionAt(path);
    return at ? [{ path, ...at }] : [];
  });
  const depth = (folder: string) => (folder ? folder.split('/').length : 0);
  return found
    .sort(
      (a, b) =>
        depth(a.folder) - depth(b.folder) ||
        (a.folder === b.folder ? a.rank - b.rank : treeOrder(a.folder, b.folder)),
    )
    .map((f) => f.path);
}

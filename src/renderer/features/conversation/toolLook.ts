import type { CallOutcome, ConversationRow, FilePatch, TaskState } from '@shared/conversation';
import { tildePath } from '@renderer/lib';

/** `mcp__github__create_issue` as "github: create issue"; Claude Code's own tools by their names. */
export function toolName(name: string): string {
  const [prefix, server, ...rest] = name.split('__');
  const tool = rest.join('__');
  return prefix === 'mcp' && server && tool ? `${server}: ${tool.replace(/_/g, ' ')}` : name;
}

/** A call's title or a file's path: one in the task's folder from there on, one under home from `~`. */
export function shownPath(title: string, cwd: string, home: string): string {
  const inside = title.startsWith(cwd) && /^[/\\]/.test(title.slice(cwd.length));
  return inside ? title.slice(cwd.length + 1) : tildePath(title, home);
}

export function lineCounts(patches: readonly FilePatch[]): { add: number; del: number } {
  const lines = patches.flatMap((patch) => patch.lines);
  const count = (mark: string) => lines.filter((line) => line.startsWith(mark)).length;
  return { add: count('+'), del: count('-') };
}

/** How a call stands: `stopped` where it ended with no result, cut off by an interrupt or its session's end. */
export type CallState = CallOutcome | TaskState;

/** What a session does: `isLive` in a turn, `isAwake` while there is one at all, which its background tasks end with. */
export interface SessionLife {
  isLive: boolean;
  isAwake: boolean;
}

export function callState(
  {
    result,
    isOver,
    task,
  }: Pick<Extract<ConversationRow, { kind: 'tool' }>, 'result' | 'isOver' | 'task'>,
  { isLive, isAwake }: SessionLife,
): CallState {
  if (task) return task === 'running' && !isAwake ? 'stopped' : task;
  if (result) return result.outcome;
  return isLive && !isOver ? 'running' : 'stopped';
}

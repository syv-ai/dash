import type {
  Answer,
  CallOutcome,
  ConversationRow,
  FilePatch,
  Question,
  TaskState,
} from '@shared/conversation/transcript';
import { tildePath } from '@renderer/lib';

/** Claude Code's tools whose names say little of what they do. */
const PLAIN_NAMES: Readonly<Record<string, string>> = {
  AskUserQuestion: 'Question',
  ExitPlanMode: 'Plan',
};

/** `mcp__github__create_issue` as "github: create issue"; Claude Code's own tools by their names, or a plain word for one. */
export function toolName(name: string): string {
  const [prefix, server, ...rest] = name.split('__');
  const tool = rest.join('__');
  return prefix === 'mcp' && server && tool
    ? `${server}: ${tool.replace(/_/g, ' ')}`
    : (PLAIN_NAMES[name] ?? name);
}

/** A call's title or a file's path: one in the task's folder from there on, one under home from `~`. */
export function shownPath(title: string, cwd: string, home: string): string {
  const inside = title.startsWith(cwd) && /^[/\\]/.test(title.slice(cwd.length));
  return inside ? title.slice(cwd.length + 1) : tildePath(title, home);
}

/** What was asked and answered, on one line: "Colour: Red · Sizes: Small", the names alone before the answers. */
export const answersLine = (questions: readonly Question[], answers: readonly Answer[]): string =>
  questions
    .map(({ name, text }) => {
      const answer = answers.find(({ question }) => question === text);
      return answer ? `${name}: ${answer.text}` : name;
    })
    .join(' · ');

/** What a plan is called: its first heading, or its first line. */
export const planTitle = (plan: string): string =>
  (/^#+ (.+)$/m.exec(plan)?.[1] ?? plan.trim().split('\n')[0]!).trim();

export function lineCounts(patches: readonly FilePatch[]): { add: number; del: number } {
  return patches.reduce((sum, patch) => ({ add: sum.add + patch.add, del: sum.del + patch.del }), {
    add: 0,
    del: 0,
  });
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

import { billedPerToken } from '@shared/claudeBilling';
import type { Task, TaskModel } from '@shared/types';
import { useRuntime } from '@renderer/state/runtime';

/**
 * The model name the header shows for a task. The status line reports what
 * the session is actually running (it follows `/model` switches); until the
 * first status line arrives, a task pinned to a model family shows that
 * family, and a task on the user's default shows nothing rather than a guess.
 * The family's version isn't guessed either: which model an alias runs is
 * Claude Code's call, per version, provider and `ANTHROPIC_DEFAULT_*_MODEL`.
 */
export function headerModelName(
  statusLineModel: string | undefined,
  taskModel: TaskModel | undefined,
): string | null {
  // Drop parenthesised qualifiers ("Opus 5.5 (1M context)" → "Opus 5.5") to
  // keep the header pill short.
  const live = statusLineModel && withoutParentheses(statusLineModel).trim();
  if (live) return live;
  if (!taskModel || taskModel === 'default') return null;
  return taskModel.charAt(0).toUpperCase() + taskModel.slice(1);
}

/** `text` without each closed `(…)` and the whitespace before it. */
function withoutParentheses(text: string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const open = text.indexOf('(', from);
    const close = open < 0 ? -1 : text.indexOf(')', open);
    if (close < 0) return out + text.slice(from);
    out += text.slice(from, open).trimEnd();
    from = close + 1;
  }
}

/** The model name the header shows for `task`, re-rendering only when its session's model changes. */
export function useTaskModelName(task: Pick<Task, 'id' | 'model'>): string | null {
  const live = useRuntime((s) => s.statusLine[task.id]?.model);
  return headerModelName(live, task.model);
}

/** Whether `taskId`'s session is billed per token (`billedPerToken`), which the model label names. */
export function useTaskBilledPerToken(taskId: string): boolean {
  return useRuntime((s) => billedPerToken(s.billing[taskId], s.statusLine[taskId]));
}

import { DEFAULT_ACCOUNT_ID } from '@shared/accounts';
import type { AccountLimits } from '@shared/rateLimits';
import { useResource } from '@renderer/platform';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { useRuntime, type LimitPaces } from '@renderer/state/runtime';

/**
 * The account a task is on: its session's, else the one its next start goes to;
 * for no task, or one Dash doesn't have, the app's. Undefined until it is read,
 * as another account's figures would be wrong ones.
 */
export function useTaskAccount(taskId: string | null): string | undefined {
  const accounts = useAccounts((s) => s.accounts);
  const task = useProjects((s) => (taskId === null ? undefined : selectTaskById(s, taskId)));
  const hasChoice = accounts.length > 1;
  const place = task ? ({ scope: 'task', id: task.id } as const) : ({ scope: 'app' } as const);
  const level = useResource(
    levelReading,
    hasChoice && !task?.sessionHome ? { key: 'account' as const, place } : null,
  ).data;
  if (!hasChoice) return DEFAULT_ACCOUNT_ID;
  const id = task?.sessionHome ?? (level && (level.own ?? level.inherited.value));
  // One that is gone runs on the default, as main has it.
  return id === undefined || accounts.some((a) => a.id === id) ? id : DEFAULT_ACCOUNT_ID;
}

const NO_PACES: LimitPaces = {};

/** The limits a task's circles show: its account's, and that account's name where there are several. */
export function useTaskLimits(taskId: string): {
  rateLimits: AccountLimits | undefined;
  paces: LimitPaces;
  account: string | undefined;
} {
  const id = useTaskAccount(taskId);
  const usage = useRuntime((s) => (id === undefined ? undefined : s.limitUsage[id]));
  const account = useAccounts((s) =>
    s.accounts.length > 1 ? s.accounts.find((a) => a.id === id)?.name : undefined,
  );
  return { rateLimits: usage?.shown, paces: usage?.paces ?? NO_PACES, account };
}

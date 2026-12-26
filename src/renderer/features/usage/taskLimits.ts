import { accountName, DEFAULT_ACCOUNT_ID } from '@shared/accounts';
import type { AccountLimits } from '@shared/rateLimits';
import { useMinuteClock, useResource } from '@renderer/platform';
import { levelReading, useAccounts } from '@renderer/state/accounts';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { useRuntime, type LimitPaces } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { levelCells, type LevelCell } from './levels';

/**
 * The account a task is on: its conversation's, whatever a main task sets for
 * those under it, else the one its session runs on, else where its next start
 * goes; for no task, or one Dash doesn't have, the app's. Undefined until it and
 * the accounts are read, as another account's figures would be wrong ones.
 */
export function useTaskAccount(taskId: string | null): string | undefined {
  const accounts = useAccounts((s) => s.accounts);
  const task = useProjects((s) => (taskId === null ? undefined : selectTaskById(s, taskId)));
  const hasChoice = accounts.length > 1;
  const place = task ? ({ scope: 'task', id: task.id } as const) : ({ scope: 'app' } as const);
  const level = useResource(
    levelReading,
    hasChoice ? { key: 'account' as const, place } : null,
  ).data;
  if (accounts.length === 0) return undefined;
  // Where the list could not be read, only the default stands in it.
  if (!hasChoice) return task?.sessionHome ?? DEFAULT_ACCOUNT_ID;
  // Until the reading is in, where its session is: one asleep that nobody wrote to starts elsewhere.
  const id = level
    ? (level.held?.value ?? level.runsOn ?? level.own ?? level.inherited.value)
    : (task?.sessionHome ?? undefined);
  // One that is gone runs on the default, as main has it.
  return id === undefined || accounts.some((a) => a.id === id) ? id : DEFAULT_ACCOUNT_ID;
}

const NO_PACES: LimitPaces = {};

/**
 * The levels the usage row and the task rail show for a task, and how fast its
 * account's limits are used, with that account's name where there are several.
 * With every account's circles (a setting), theirs stand in the accounts' order,
 * whichever task is in view.
 */
export function useTaskLevels(taskId: string): {
  cells: LevelCell[];
  rateLimits: AccountLimits | undefined;
  paces: LimitPaces;
  account: string | undefined;
} {
  const contextUsage = useRuntime((s) => s.contextUsage[taskId]);
  const limitUsage = useRuntime((s) => s.limitUsage);
  const accounts = useAccounts((s) => s.accounts);
  const showSession = useSettings((s) => s.showUsageInline);
  const showLimits = useSettings((s) => s.showRateLimits);
  const isEvery = useSettings((s) => s.limitCircles === 'every');
  const now = useMinuteClock();
  const id = useTaskAccount(taskId);
  const usage = id === undefined ? undefined : limitUsage[id];
  const hasSeveral = accounts.length > 1;
  const own = hasSeveral ? accounts.find((a) => a.id === id) : undefined;
  const account = own && accountName(own);
  const rateLimits = usage?.shown;
  const cells = levelCells({
    contextUsage,
    rateLimits,
    account,
    everyAccount:
      isEvery && hasSeveral
        ? accounts.map((a) => ({
            id: a.id,
            name: accountName(a),
            limits: limitUsage[a.id]?.shown,
            isCurrent: a.id === id,
          }))
        : undefined,
    showSession,
    showLimits,
    now,
  });
  return { cells, rateLimits, paces: usage?.paces ?? NO_PACES, account };
}

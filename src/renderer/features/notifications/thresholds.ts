import { accountName, joinNames } from '@shared/accounts';
import { LIMIT_KEYS, type AccountLimits } from '@shared/rateLimits';
import { useAccounts } from '@renderer/state/accounts';
import { useRuntime } from '@renderer/state/runtime';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { anyOf, onSelect, shallowEqual, toast, type Unsubscribe } from '@renderer/platform';

/** Each limit's threshold setting, and its name in the toast. */
const LIMITS = {
  fiveHour: { threshold: 'fiveHourPercentage', name: '5-hour' },
  sevenDay: { threshold: 'sevenDayPercentage', name: '7-day' },
} as const;

/**
 * Toast once when a session's context or an account's limits cross their
 * threshold, again only after the reading has dropped below 90% of it.
 * Checked when the usage, the thresholds, the accounts or the task names change.
 */
export function alertThresholds(): Unsubscribe {
  const fired = new Set<string>();

  const check = () => {
    const { contextUsage, limitReadings } = useRuntime.getState();
    const thresholds = useSettings.getState().usageThresholds;
    const { accounts } = useAccounts.getState();
    const projects = useProjects.getState();
    // Forget what fired for a task with no context reading any more. A login's
    // stays: its number is no other's, and it may be signed in to again.
    for (const key of fired) {
      if (key.startsWith('login:')) continue;
      if (!contextUsage[key.split(':')[0]!]) fired.delete(key);
    }

    const fire = (key: string, value: number, threshold: number | null, label: string) => {
      if (threshold === null || threshold <= 0) return;
      if (value < threshold * 0.9) {
        fired.delete(key);
        return;
      }
      if (value >= threshold && !fired.has(key)) {
        fired.add(key);
        toast.warning(label, { key: `threshold:${key}` });
      }
    };

    // Context window is per session, so each task on its own.
    for (const [taskId, usage] of Object.entries(contextUsage)) {
      // Unnamed, the toast can't say which task: the key stays unfired until it is.
      const taskName = selectTaskById(projects, taskId)?.name;
      if (!taskName) continue;
      fire(
        `${taskId}:context`,
        usage.percentage,
        thresholds.contextPercentage,
        `${taskName}: Context at ${Math.round(usage.percentage)}%`,
      );
    }

    // Rate limits are a login's: its reading, not any one session's status
    // line, which can be stale, and one toast for all the accounts on it.
    const logins = new Map<number, { limits: AccountLimits; names: string[] }>();
    for (const account of accounts) {
      const reading = limitReadings[account.id];
      if (!reading) continue;
      const name = accountName(account);
      const known = logins.get(reading.login);
      if (known) known.names.push(name);
      else logins.set(reading.login, { limits: reading.limits, names: [name] });
    }
    for (const [login, { limits, names }] of logins) {
      for (const limit of LIMIT_KEYS) {
        const pct = limits[limit]?.usedPercentage ?? 0;
        const label = `${LIMITS[limit].name} rate limit at ${Math.round(pct)}%`;
        fire(
          `login:${login}:${limit}`,
          pct,
          thresholds[LIMITS[limit].threshold],
          accounts.length > 1 ? `${joinNames(names)}: ${label}` : label,
        );
      }
    }
  };

  return onSelect(
    anyOf(useRuntime, useSettings, useAccounts, useProjects),
    () => [
      useRuntime.getState().contextUsage,
      useRuntime.getState().limitReadings,
      useSettings.getState().usageThresholds,
      useAccounts.getState().accounts,
      useProjects.getState().tasksByProject,
      useProjects.getState().orchestrator,
    ],
    check,
    { immediate: true, equals: shallowEqual },
  );
}

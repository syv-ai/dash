import type { Task } from '@shared/types';
import { useRuntime } from '@renderer/state/runtime';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { anyOf, onSelect, shallowEqual, toast, type Unsubscribe } from '@renderer/platform';

/** Task names by id, across projects.
 *  @internal Test seam: notificationRules.test.ts checks it alone. */
export function taskNamesOf(tasksByProject: Record<string, Task[]>): Record<string, string> {
  const names: Record<string, string> = {};
  for (const tasks of Object.values(tasksByProject)) {
    for (const t of tasks) names[t.id] = t.name;
  }
  return names;
}

/**
 * Toast once when a session's context or the account's limits cross their
 * threshold, again only after the reading has dropped below 90% of it.
 * Checked when the usage, the thresholds or the task names change.
 */
export function alertThresholds(): Unsubscribe {
  const fired = new Set<string>();

  const check = () => {
    const { contextUsage, rateLimits } = useRuntime.getState();
    const thresholds = useSettings.getState().usageThresholds;
    const taskNames = taskNamesOf(useProjects.getState().tasksByProject);
    // Forget fired context keys for tasks with no context reading any more.
    // Account-wide rate-limit keys ('global:*') are kept across task churn.
    for (const key of fired) {
      if (key.startsWith('global:')) continue;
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
      const taskName = taskNames[taskId];
      if (!taskName) continue;
      fire(
        `${taskId}:context`,
        usage.percentage,
        thresholds.contextPercentage,
        `${taskName}: Context window at ${Math.round(usage.percentage)}%`,
      );
    }

    // Rate limits are account-wide: the merged reading (`mergeRateLimits`),
    // not any one session's snapshot, which can be stale.
    const fh = rateLimits?.fiveHour?.usedPercentage ?? 0;
    fire(
      'global:fiveHour',
      fh,
      thresholds.fiveHourPercentage,
      `5-hour rate limit at ${Math.round(fh)}%`,
    );
    const sd = rateLimits?.sevenDay?.usedPercentage ?? 0;
    fire(
      'global:sevenDay',
      sd,
      thresholds.sevenDayPercentage,
      `7-day rate limit at ${Math.round(sd)}%`,
    );
  };

  return onSelect(
    anyOf(useRuntime, useSettings, useProjects),
    () => [
      useRuntime.getState().contextUsage,
      useRuntime.getState().rateLimits,
      useSettings.getState().usageThresholds,
      useProjects.getState().tasksByProject,
    ],
    check,
    { immediate: true, equals: shallowEqual },
  );
}

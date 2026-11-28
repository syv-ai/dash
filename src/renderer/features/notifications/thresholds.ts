import { taskNamesOf } from './taskNames';
import { useRuntime } from '@renderer/state/runtime';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { anyOf, onSelect, shallowEqual, toast, type Unsubscribe } from '@renderer/platform';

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
    // Forget fired context keys for PTYs that no longer exist. Account-wide
    // rate-limit keys ('global:*') are kept across PTY churn.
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

    // Context window is per session, so each PTY on its own.
    for (const [ptyId, usage] of Object.entries(contextUsage)) {
      // No task name means the toast can't say which task it is about; skip
      // it. The key stays unfired, so it fires once the name is known.
      const taskName = taskNames[ptyId];
      if (!taskName) continue;
      fire(
        `${ptyId}:context`,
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

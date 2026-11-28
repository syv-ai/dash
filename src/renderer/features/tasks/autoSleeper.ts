import {
  autoSleepAfterMs,
  checkEveryMs,
  dueForSleep,
  restingTaskIds,
  trackRest,
} from './autoSleep';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { clock, onSelect, type Unsubscribe } from '@renderer/platform';

/** Dev-only: a shorter duration, in ms, to test auto-sleep quickly. */
const devOverride = import.meta.env.DEV
  ? (import.meta.env.VITE_DASH_AUTO_SLEEP_AFTER_MS as string | undefined)
  : undefined;

function restingNow(): string[] {
  const { activeTaskId, tasksByProject } = useProjects.getState();
  const runtime = useRuntime.getState();
  const protectedIds = new Set<string>();
  for (const tasks of Object.values(tasksByProject)) {
    for (const t of tasks) if (t.protected) protectedIds.add(t.id);
  }
  return restingTaskIds({
    activity: runtime.taskActivity,
    activeTaskId,
    unseen: useSettings.getState().unseenTaskIds,
    protectedIds,
    remoteControlIds: new Set(Object.keys(runtime.remoteControlStates)),
  });
}

/**
 * Settings → System health → Auto-sleep: puts a task's session to sleep, as
 * its "Put to sleep" does, once it has rested, seen, for the chosen time.
 * The rest clocks follow every store change, so a turn between two checks
 * still restarts one; the check itself is coarse (checkEveryMs). It lives in
 * the renderer because "seen" (unseenTaskIds) and the task on screen are the
 * renderer's, as are the terminals a sleep disposes. A change of the setting
 * starts the clocks over with the new limit.
 */
export function autoSleep(): Unsubscribe {
  let stopSleeper: Unsubscribe | null = null;
  const off = onSelect(
    useSettings,
    (s) => s.autoSleepAfter,
    (after) => {
      stopSleeper?.();
      stopSleeper = startSleeper(after);
    },
    { immediate: true },
  );
  return () => {
    off();
    stopSleeper?.();
  };
}

type AutoSleepAfter = ReturnType<typeof useSettings.getState>['autoSleepAfter'];

/** The rest clocks and the coarse check for one limit; null when it is off. */
function startSleeper(after: AutoSleepAfter): Unsubscribe | null {
  const afterMs = autoSleepAfterMs(after, devOverride);
  if (afterMs === null) return null;
  let restSince = new Map<string, number>();
  const observe = () => {
    restSince = trackRest(restSince, restingNow(), Date.now());
  };
  const unsubscribe = [
    useRuntime.subscribe(observe),
    useProjects.subscribe(observe),
    useSettings.subscribe(observe),
  ];
  observe();
  const stopTicks = clock.every(
    checkEveryMs(afterMs),
    () => {
      observe();
      for (const id of dueForSleep(restSince, Date.now(), afterMs)) {
        restSince.delete(id);
        void useProjects.getState().closeTask(id, 'auto_sleep');
      }
    },
    // A background window still sleeps its idle tasks.
    { pauseWhen: 'never' },
  );
  return () => {
    stopTicks();
    for (const off of unsubscribe) off();
  };
}

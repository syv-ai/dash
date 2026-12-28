import {
  autoSleepAfterMs,
  checkEveryMs,
  dueForSleep,
  restingTaskIds,
  trackRest,
} from './autoSleep';
import { selectAllTasks, useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings, type AutoSleepAfter } from '@renderer/state/settings';
import { mayBeLinked } from '@shared/pty';
import { clock, onSelect, type Unsubscribe } from '@renderer/platform';

/** Dev-only: a shorter duration, in ms, to test auto-sleep quickly. */
const devOverride = import.meta.env.DEV
  ? (import.meta.env.VITE_DASH_AUTO_SLEEP_AFTER_MS as string | undefined)
  : undefined;

function restingNow(): string[] {
  const projects = useProjects.getState();
  const runtime = useRuntime.getState();
  const protectedIds = new Set(
    selectAllTasks(projects)
      .filter((t) => t.protected)
      .map((t) => t.id),
  );
  return restingTaskIds({
    activity: runtime.taskActivity,
    activeTaskId: projects.activeTaskId,
    unseen: useSettings.getState().unseenTaskIds,
    protectedIds,
    remoteControlIds: new Set(
      Object.keys(runtime.remoteControlStates).filter((id) =>
        mayBeLinked(runtime.remoteControlStates[id]),
      ),
    ),
  });
}

/**
 * Auto-sleep: puts a task's session to sleep once it has rested, seen, for the
 * chosen time. The rest clocks follow every store change, so a turn between two
 * coarse checks still restarts one. It lives in the renderer because "seen" and
 * the task on screen are the renderer's, as are the terminals a sleep disposes.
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

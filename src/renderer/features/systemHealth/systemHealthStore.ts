import { useMemo } from 'react';
import { create } from 'zustand';
import {
  HEALTH_HISTORY_MS,
  HEALTH_HISTORY_POINTS,
  HealthHistory,
  type HealthPoint,
  type SystemHealthSnapshot,
} from '@shared/systemHealth';
import { createWatch, ipc, unwrap } from '@renderer/platform';
import { idleTaskIds, useRuntime } from '@renderer/state/runtime';
import { useProjects } from '@renderer/state/projects';

interface SystemHealthState {
  /** Main's last sample while the health icon is on (`systemHealth:snapshot`),
   *  or null before the first one and while the icon is off. */
  snapshot: SystemHealthSnapshot | null;
  /** The popover's timeline: main's (`systemHealthHistory`, asked for as the
   *  popover opens), then each snapshot's point. Main keeps the record; this
   *  is its copy, so a reload loses nothing. */
  history: readonly HealthPoint[];
  setSnapshot: (snapshot: SystemHealthSnapshot | null) => void;
  setHistory: (history: readonly HealthPoint[]) => void;
}

const newRing = () => new HealthHistory(HEALTH_HISTORY_POINTS, HEALTH_HISTORY_MS);
/** The same ring main keeps (`@shared/systemHealth`); `history` is what it reads. */
let ring = newRing();

export const useSystemHealthStore = create<SystemHealthState>((set) => ({
  snapshot: null,
  history: [],
  setSnapshot: (snapshot) => {
    if (!snapshot) {
      ring = newRing();
      set({ snapshot: null, history: [] });
      return;
    }
    ring.push({ at: snapshot.sampledAt, totalBytes: snapshot.totalBytes });
    set({ snapshot, history: ring.points() });
  },
  // Main's record, plus any point a snapshot brought while the ask was on its way.
  setHistory: (history) => {
    // Only the points newer than main's: an older one is one main has, not a clock step.
    const newest = history[history.length - 1]?.at ?? -Infinity;
    const brought = ring.points().filter((point) => point.at > newest);
    ring = newRing();
    for (const point of [...history, ...brought]) ring.push(point);
    set({ history: ring.points() });
  },
}));

/**
 * Main's live sampling (every 5 s, not 30), held while the health popover is
 * open; each acquire also asks main for the timeline so far; an answer that
 * lands after it closed is dropped.
 */
export const healthLive = createWatch<'popover'>({
  key: (k) => k,
  start: () => {
    let open = true;
    void ipc()
      .watchHold({ kind: 'health' })
      .catch(() => {});
    void ipc()
      .systemHealthHistory()
      .then(unwrap)
      .then(
        (history) => {
          if (open) useSystemHealthStore.getState().setHistory(history);
        },
        (error: unknown) => console.warn('[systemHealth] history failed', error),
      );
    return () => {
      open = false;
      void ipc()
        .watchRelease({ kind: 'health' })
        .catch(() => {});
    };
  },
});

/** The tasks "Sleep N idle tasks" would put to sleep right now. */
export function idleTasksNow(): string[] {
  return idleTaskIds(useRuntime.getState().taskActivity, useProjects.getState().activeTaskId);
}

/** Put every idle task to sleep, through the task's own "Put to sleep"; the
 *  memory warning's and the health popover's action. Returns how many. */
export function sleepIdleTasks(): number {
  const ids = idleTasksNow();
  for (const id of ids) void useProjects.getState().closeTask(id);
  return ids.length;
}

/** A live session's memory in the last sample, or null without one (the
 *  health icon off, the session asleep or started since). */
export function useTaskMemoryBytes(taskId: string): number | null {
  return useSystemHealthStore(
    (s) => s.snapshot?.tasks.find((t) => t.taskId === taskId)?.bytes ?? null,
  );
}

/** Every live session's memory in the last sample, by task id. */
export function useSessionMemory(): ReadonlyMap<string, number> {
  const tasks = useSystemHealthStore((s) => s.snapshot?.tasks);
  return useMemo(() => new Map(tasks?.map((t) => [t.taskId, t.bytes])), [tasks]);
}

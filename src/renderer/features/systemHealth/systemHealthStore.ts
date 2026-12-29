import { useMemo } from 'react';
import { create } from 'zustand';
import { caught } from '@shared/caught';
import {
  HEALTH_HISTORY_MS,
  HEALTH_HISTORY_POINTS,
  HealthHistory,
  leftToast,
  whyLeft,
  type HealthPoint,
  type SystemHealthSnapshot,
  type TaskProcess,
} from '@shared/systemHealth';
import { plural } from '@renderer/lib';
import { duration } from '@shared/time';
import { confirm, createWatch, ipc, request, toast, track } from '@renderer/platform';
import { portsLabel } from './memoryWarning';
import { idleTaskIds, useRuntime } from '@renderer/state/runtime';
import { useProjects } from '@renderer/state/projects';

interface SystemHealthState {
  /** Main's last sample while the health icon is on (`systemHealth:snapshot`),
   *  or null before the first one and while the icon is off. */
  snapshot: SystemHealthSnapshot | null;
  /** The popover's timeline: main's (`systemHealth:history`, asked for as the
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
      .invoke('watch:hold', { kind: 'health' })
      .catch((err: unknown) => caught('systemHealth.hold', err));
    void request('systemHealth:history').then(
      (history) => {
        if (open) useSystemHealthStore.getState().setHistory(history);
      },
      (error: unknown) => caught('systemHealth.history', error, 'the history was not read'),
    );
    return () => {
      open = false;
      void ipc()
        .invoke('watch:release', { kind: 'health' })
        .catch((err: unknown) => caught('systemHealth.release', err));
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

/** Put one idle task to sleep from its row in the health popover. */
export function sleepTaskFromHealth(taskId: string): void {
  void useProjects.getState().closeTask(taskId);
  track('memory_warning_acted', { source: 'health_row', task_count: 1 });
}

/** Ask before stopping what runs on its own: nothing tells Docker from a forgotten server but the
 *  person. */
export function confirmStop(
  task: { name: string | null; hasSession: boolean },
  { program, endCount, ageSec, ports }: TaskProcess,
): Promise<boolean> {
  const listens = portsLabel(ports);
  const under = endCount - 1;
  const use = task.hasSession ? 'its session may still be using it' : 'it runs on its own';
  return confirm({
    title: `Stop ${program.isApp ? 'the app ' : ''}${program.name}?`,
    message: [
      `${task.name ?? 'A deleted task'} started it ${duration(ageSec * 1000)} ago, and ${use}.`,
      listens && `It ${listens}.`,
      under > 0 && `Stopping it also ends the ${plural(under, 'process', 'processes')} under it.`,
    ]
      .filter(Boolean)
      .join(' '),
    confirmLabel: 'Stop',
    focusCancel: true,
  });
}

/** End a process a task left running, from its row in the health popover. Main samples
 *  again after, so the row goes with the next snapshot. */
export async function stopLeftRunning(
  taskId: string,
  { pid, startedAt, detached }: Pick<TaskProcess, 'pid' | 'startedAt' | 'detached'>,
): Promise<void> {
  try {
    const outcome = await request('systemHealth:stopProcess', {
      taskId,
      pid,
      startedAt,
      detached,
    });
    if (outcome.kind === 'already-ended') toast.info('It had already ended');
    if (outcome.kind === 'no-session') {
      toast.info("The task's session isn't running, so nothing was stopped");
    }
    if (outcome.kind === 'still-running') {
      toast.info('Asked to quit, but still running', leftToast(outcome.left));
    }
    if (outcome.kind === 'window-open') {
      toast.info('Left what has a window open', leftToast(outcome.left));
    }
    if (outcome.kind === 'stopped' && outcome.apart.length > 0) {
      const { apart } = outcome;
      const left = { processes: apart, reason: whyLeft({ unended: [], apart }) };
      toast.info('Stopped, but for what it runs apart', leftToast(left));
    }
  } catch (e) {
    toast.failure('Failed to stop the process', e);
  }
}

/** Every live session's memory in the last sample, by task id: none for a
 *  session asleep or started since, and none while the health icon is off. */
export function useSessionMemory(): ReadonlyMap<string, number> {
  const tasks = useSystemHealthStore((s) => s.snapshot?.tasks);
  return useMemo(
    () => new Map(tasks?.flatMap((t) => (t.bytes === null ? [] : [[t.taskId, t.bytes]]))),
    [tasks],
  );
}

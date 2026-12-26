import {
  healthLevel,
  REARM_RATIO,
  type HealthLevel,
  type MemoryMetric,
  type MemoryPressure,
  type SystemReport,
  type TaskProcess,
  type TaskUsage,
} from '@shared/systemHealth';

/** The machine's part of `dashctl system get`, and of a watch's `system` line. */
export interface MachineView {
  memory: {
    metric: MemoryMetric;
    totalBytes: number | null;
    availableBytes: number | null;
    pressure: MemoryPressure | null;
    dashBytes: number;
    warningBytes: number;
    level: HealthLevel;
  };
  cpu: SystemReport['cpu'];
}

export function machineView(report: SystemReport): MachineView {
  return {
    memory: {
      metric: report.metric,
      totalBytes: report.machine?.totalBytes ?? null,
      availableBytes: report.machine?.availableBytes ?? null,
      pressure: report.pressure,
      dashBytes: report.dashBytes,
      warningBytes: report.thresholdBytes,
      level: report.level,
    },
    cpu: report.cpu,
  };
}

/** A line of `dashctl system watch`. */
export type SystemWatchEvent =
  | ({ event: 'system' } & MachineView)
  | {
      event: 'task-memory';
      taskId: string;
      name: string | null;
      memoryBytes: number;
      above: boolean;
    }
  | {
      event: 'left-running';
      taskId: string;
      name: string | null;
      process: Omit<TaskProcess, 'leftRunning' | 'startedAt' | 'program' | 'endCount' | 'ports'>;
    }
  | { event: 'left-running-ended'; taskId: string; pid: number };

/** One failed read turns footprint into RSS, or the pressure into null. Only once
 *  this many samples in a row say so is it the machine that has changed. */
const LASTING_SAMPLES = 3;

export interface SystemWatchState {
  /** What the last `system` line said; null before the first. */
  machine: { metric: MemoryMetric; pressure: MemoryPressure | null; level: HealthLevel } | null;
  /** How many samples in a row carried another metric than `machine`'s. */
  otherMetric: number;
  /** How many samples in a row had no pressure, where `machine` has one. */
  noPressure: number;
  /** Dash's total in `machine`'s metric, and the threshold it was held to. */
  dashBytes: number;
  thresholdBytes: number;
  /** That total reached the threshold and hasn't come back. */
  over: boolean;
  /** The tasks last reported above the line, by id. */
  above: ReadonlyMap<string, Pick<TaskUsage, 'taskId' | 'name'>>;
  /** The processes reported as left running that still are the task's, by `processKey`. */
  leftRunning: ReadonlyMap<string, { taskId: string; pid: number }>;
}

export const INITIAL_WATCH_STATE: SystemWatchState = {
  machine: null,
  otherMetric: 0,
  noPressure: 0,
  dashBytes: 0,
  thresholdBytes: 0,
  over: false,
  above: new Map(),
  leftRunning: new Map(),
};

const processKey = (taskId: string, pid: number): string => `${taskId}:${pid}`;

/** Whether `bytes` counts as past `line`: once it was, until it is under REARM_RATIO of it. */
const isPast = (bytes: number, line: number, was: boolean): boolean =>
  bytes >= line * (was ? REARM_RATIO : 1);

/** One report's lines: `system` first and when the pressure, level or metric changes,
 *  `task-memory` as one of the report's tasks reaches `aboveBytes` or comes back, and
 *  `left-running` for a process that has become so, until it is no longer the task's. */
export function stepSystemWatch(
  state: SystemWatchState,
  report: SystemReport,
  { aboveBytes }: { aboveBytes?: number },
): { state: SystemWatchState; lines: SystemWatchEvent[] } {
  const last = state.machine;
  const otherMetric = last && last.metric !== report.metric ? state.otherMetric + 1 : 0;
  const comparable = otherMetric === 0 || otherMetric >= LASTING_SAMPLES;

  let { over, dashBytes, thresholdBytes } = state;
  if (comparable) {
    const was = over && thresholdBytes === report.thresholdBytes;
    ({ dashBytes, thresholdBytes } = report);
    over = isPast(dashBytes, thresholdBytes, was);
  }
  const known = last?.pressure ?? null;
  const noPressure = known !== null && report.pressure === null ? state.noPressure + 1 : 0;
  const pressure = report.pressure ?? (noPressure < LASTING_SAMPLES ? known : null);
  const level = healthLevel({ totalBytes: over ? thresholdBytes : 0, thresholdBytes, pressure });
  const machine = { metric: comparable ? report.metric : last!.metric, pressure, level };

  const lines: SystemWatchEvent[] = [];
  if (
    last?.metric !== machine.metric ||
    last.pressure !== machine.pressure ||
    last.level !== machine.level
  ) {
    // In a sample of another metric the last total stands, so the level, the bytes
    // and the metric of a line always belong together.
    lines.push({
      event: 'system',
      ...machineView({ ...report, ...machine, dashBytes, thresholdBytes }),
    });
  }

  const above = new Map(state.above);
  if (aboveBytes !== undefined) {
    if (comparable) {
      for (const { taskId, name, memoryBytes } of report.tasks) {
        if (memoryBytes === null) continue;
        const was = above.has(taskId);
        const is = isPast(memoryBytes, aboveBytes, was);
        if (is) above.set(taskId, { taskId, name });
        else above.delete(taskId);
        if (is !== was) {
          lines.push({ event: 'task-memory', taskId, name, memoryBytes, above: is });
        }
      }
    }
    const live = new Set(report.tasks.flatMap((t) => (t.memoryBytes === null ? [] : t.taskId)));
    for (const { taskId, name } of state.above.values()) {
      if (live.has(taskId)) continue;
      above.delete(taskId);
      lines.push({ event: 'task-memory', taskId, name, memoryBytes: 0, above: false });
    }
  }

  // One already reported stays so, whatever its size does meanwhile.
  const leftRunning = new Map(state.leftRunning);
  const running = new Set<string>();
  for (const { taskId, name, processes } of report.tasks) {
    for (const {
      leftRunning: left,
      pid,
      command,
      ageSec,
      memoryBytes,
      processCount,
      detached,
    } of processes) {
      const key = processKey(taskId, pid);
      running.add(key);
      if (!left || leftRunning.has(key)) continue;
      leftRunning.set(key, { taskId, pid });
      const process = { pid, command, ageSec, memoryBytes, processCount, detached };
      lines.push({ event: 'left-running', taskId, name, process });
    }
  }
  for (const [key, { taskId, pid }] of state.leftRunning) {
    if (running.has(key)) continue;
    leftRunning.delete(key);
    lines.push({ event: 'left-running-ended', taskId, pid });
  }
  return {
    state: {
      machine,
      otherMetric: comparable ? 0 : otherMetric,
      noPressure,
      dashBytes,
      thresholdBytes,
      over,
      above,
      leftRunning,
    },
    lines,
  };
}

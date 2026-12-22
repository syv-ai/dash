import {
  healthLevel,
  REARM_RATIO,
  type HealthLevel,
  type MemoryMetric,
  type MemoryPressure,
  type SystemReport,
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
      name: string;
      memoryBytes: number;
      above: boolean;
    };

/** A byte count changes meaning (footprint to RSS) when one read fails, so the
 *  other metric is compared only once this many samples in a row carry it: then
 *  the machine can't measure the first any more. */
const METRIC_CHANGE_SAMPLES = 3;

export interface SystemWatchState {
  /** What the last `system` line said; null before the first. */
  machine: { metric: MemoryMetric; pressure: MemoryPressure | null; level: HealthLevel } | null;
  /** How many samples in a row carried another metric than `machine`'s. */
  otherMetric: number;
  /** Dash's total reached the warning and hasn't come back; for that threshold. */
  over: boolean;
  thresholdBytes: number;
  /** The tasks last reported above the line, by id. */
  above: ReadonlyMap<string, Pick<TaskUsage, 'taskId' | 'name'>>;
}

export const INITIAL_WATCH_STATE: SystemWatchState = {
  machine: null,
  otherMetric: 0,
  over: false,
  thresholdBytes: 0,
  above: new Map(),
};

/** Whether `bytes` counts as past `line`: once it was, until it is under REARM_RATIO of it. */
const isPast = (bytes: number, line: number, was: boolean): boolean =>
  bytes >= line * (was ? REARM_RATIO : 1);

/** One report's lines: `system` first and when the pressure, level or metric changes,
 *  and `task-memory` as one of the report's tasks reaches `aboveBytes` or comes back. */
export function stepSystemWatch(
  state: SystemWatchState,
  report: SystemReport,
  { aboveBytes }: { aboveBytes?: number },
): { state: SystemWatchState; lines: SystemWatchEvent[] } {
  const last = state.machine;
  const otherMetric = last && last.metric !== report.metric ? state.otherMetric + 1 : 0;
  const comparable = otherMetric === 0 || otherMetric >= METRIC_CHANGE_SAMPLES;

  let { over, thresholdBytes } = state;
  if (comparable) {
    const was = over && thresholdBytes === report.thresholdBytes;
    thresholdBytes = report.thresholdBytes;
    over = isPast(report.dashBytes, thresholdBytes, was);
  }
  // Null where the read failed, or where there is no such signal and never was.
  const pressure = report.pressure ?? last?.pressure ?? null;
  const level = healthLevel({ totalBytes: over ? thresholdBytes : 0, thresholdBytes, pressure });
  const machine = { metric: comparable ? report.metric : last!.metric, pressure, level };

  const lines: SystemWatchEvent[] = [];
  if (
    last?.metric !== machine.metric ||
    last.pressure !== machine.pressure ||
    last.level !== machine.level
  ) {
    lines.push({ event: 'system', ...machineView({ ...report, pressure, level }) });
  }

  const above = new Map(state.above);
  if (aboveBytes !== undefined) {
    if (comparable) {
      for (const { taskId, name, memoryBytes } of report.tasks) {
        const was = above.has(taskId);
        const is = isPast(memoryBytes, aboveBytes, was);
        if (is) above.set(taskId, { taskId, name });
        else above.delete(taskId);
        if (is !== was) {
          lines.push({ event: 'task-memory', taskId, name, memoryBytes, above: is });
        }
      }
    }
    const live = new Set(report.tasks.map((t) => t.taskId));
    for (const { taskId, name } of state.above.values()) {
      if (live.has(taskId)) continue;
      above.delete(taskId);
      lines.push({ event: 'task-memory', taskId, name, memoryBytes: 0, above: false });
    }
  }
  return {
    state: {
      machine,
      otherMetric: comparable ? 0 : otherMetric,
      over,
      thresholdBytes,
      above,
    },
    lines,
  };
}

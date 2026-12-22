import {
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

export interface SystemWatchState {
  /** The pressure and level of the last `system` line; null before the first. */
  machine: Pick<MachineView['memory'], 'pressure' | 'level'> | null;
  /** The tasks last reported above the line, by id. */
  above: ReadonlyMap<string, Pick<TaskUsage, 'taskId' | 'name'>>;
}

export const INITIAL_WATCH_STATE: SystemWatchState = { machine: null, above: new Map() };

/** One report's lines: `system` first and when the pressure or level changes, and
 *  `task-memory` as one of the report's tasks reaches `aboveBytes` or comes back. */
export function stepSystemWatch(
  state: SystemWatchState,
  report: SystemReport,
  { aboveBytes }: { aboveBytes?: number },
): { state: SystemWatchState; lines: SystemWatchEvent[] } {
  const lines: SystemWatchEvent[] = [];
  const { pressure, level } = report;
  if (state.machine?.pressure !== pressure || state.machine.level !== level) {
    lines.push({ event: 'system', ...machineView(report) });
  }

  const above = new Map(state.above);
  if (aboveBytes !== undefined) {
    for (const { taskId, name, memoryBytes } of report.tasks) {
      const wasAbove = above.has(taskId);
      const isAbove = memoryBytes >= aboveBytes * (wasAbove ? REARM_RATIO : 1);
      if (isAbove) above.set(taskId, { taskId, name });
      else above.delete(taskId);
      if (isAbove !== wasAbove) {
        lines.push({ event: 'task-memory', taskId, name, memoryBytes, above: isAbove });
      }
    }
    const live = new Set(report.tasks.map((t) => t.taskId));
    for (const { taskId, name } of state.above.values()) {
      if (live.has(taskId)) continue;
      above.delete(taskId);
      lines.push({ event: 'task-memory', taskId, name, memoryBytes: 0, above: false });
    }
  }
  return { state: { machine: { pressure, level }, above }, lines };
}

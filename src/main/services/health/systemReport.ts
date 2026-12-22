/** What `dashctl system` reads, built from one health measurement. Pure, so the
 *  figures are tested without a process table. */
import {
  healthLevel,
  type MachineMemory,
  type MemoryMetric,
  type MemoryPressure,
  type SystemReport,
  type TaskHealth,
  type TaskMemory,
} from '@shared/systemHealth';
import { subtreeBytes, taskProcesses, type ProcRow, type TreeRoot } from './processTree';

/** The key of Dash's own processes in the tree walk (task keys are task ids). */
const DASH_ROOT = Symbol('dash');

interface HeldProcesses {
  rows: readonly ProcRow[];
  bytesByPid: ReadonlyMap<number, number>;
  /** Live task sessions, by their supervisor pid. */
  sessions: readonly { taskId: string; name: string; pid: number }[];
  /** Whether `bytesByPid` is in a metric to flag a process by (`Measurement.flagsProcesses`). */
  flagsProcesses: boolean;
  /** Main, then Electron's other processes. */
  dashPids: readonly number[];
}

/** Dash and every session together, and each session's tree, heaviest first. */
export function sumMemory(held: Omit<HeldProcesses, 'flagsProcesses'>): {
  totalBytes: number;
  tasks: TaskMemory[];
} {
  const roots: TreeRoot<string | typeof DASH_ROOT>[] = held.sessions.map((s) => ({
    key: s.taskId,
    pid: s.pid,
  }));
  // Last, so a session that runs under main still counts as its task. Electron's
  // own processes are listed for any outside main's tree (all of them on
  // Windows, where there is no tree).
  for (const pid of held.dashPids) roots.push({ key: DASH_ROOT, pid });
  const names = new Map(held.sessions.map((s) => [s.taskId, s.name]));

  let totalBytes = 0;
  const tasks: TaskMemory[] = [];
  for (const [key, bytes] of subtreeBytes(held.rows, roots, held.bytesByPid)) {
    totalBytes += bytes;
    if (key !== DASH_ROOT) tasks.push({ taskId: key, name: names.get(key) ?? '', bytes });
  }
  tasks.sort((a, b) => b.bytes - a.bytes);
  return { totalBytes, tasks };
}

/** `tasks` for the health icon's snapshot, each with its processes left running. */
export function withLeftRunning(
  tasks: readonly TaskMemory[],
  { rows, bytesByPid, sessions, flagsProcesses }: Omit<HeldProcesses, 'dashPids'>,
): TaskHealth[] {
  const pids = new Map(sessions.map((s) => [s.taskId, s.pid]));
  return tasks.map((task) => {
    const pid = pids.get(task.taskId);
    const processes = pid === undefined ? [] : taskProcesses(rows, pid, bytesByPid, flagsProcesses);
    return { ...task, leftRunning: processes.filter((p) => p.leftRunning) };
  });
}

export interface SystemReportInput {
  at: number;
  metric: MemoryMetric;
  /** The `ps` listing with commands; empty where there is no `ps`. */
  rows: readonly ProcRow[];
  bytesByPid: ReadonlyMap<number, number>;
  sessions: HeldProcesses['sessions'];
  flagsProcesses: boolean;
  totalBytes: number;
  tasks: readonly TaskMemory[];
  machine: MachineMemory | null;
  pressure: MemoryPressure | null;
  thresholdBytes: number;
  cpu: SystemReport['cpu'];
}

export function buildSystemReport(input: SystemReportInput): SystemReport {
  const { rows, bytesByPid, totalBytes, thresholdBytes, pressure, flagsProcesses } = input;
  const pids = new Map(input.sessions.map((s) => [s.taskId, s.pid]));
  const running = new Set(rows.map((r) => r.pid));
  return {
    sampledAt: input.at,
    metric: input.metric,
    machine: input.machine,
    pressure,
    dashBytes: totalBytes,
    thresholdBytes,
    level: healthLevel({ totalBytes, thresholdBytes, pressure }),
    cpu: input.cpu,
    // A session with no process (it just ended, or there is no `ps`) uses nothing known.
    tasks: input.tasks.flatMap(({ taskId, name, bytes }) => {
      const pid = pids.get(taskId);
      if (pid === undefined || !running.has(pid)) return [];
      return [
        {
          taskId,
          name,
          memoryBytes: bytes,
          processes: taskProcesses(rows, pid, bytesByPid, flagsProcesses),
        },
      ];
    }),
  };
}

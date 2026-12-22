/** What `dashctl system` reads, built from one health measurement. Pure, so the
 *  figures are tested without a process table. */
import {
  healthLevel,
  type MachineMemory,
  type MemoryMetric,
  type MemoryPressure,
  type SystemReport,
  type TaskMemory,
} from '@shared/systemHealth';
import { taskProcesses, type ProcRow } from './processTree';
import type { ProcessOwnership } from './taskOwnership';

const PROCESSES_PER_TASK = 5;

interface HeldProcesses {
  bytesByPid: ReadonlyMap<number, number>;
  /** Live task sessions, by their supervisor pid. */
  sessions: readonly { taskId: string; name: string; pid: number }[];
  /** What each session, and Dash, holds of the listing. */
  ownership: ProcessOwnership;
  /** Main, then Electron's other processes. */
  dashPids: readonly number[];
}

/** Dash and every session together, and what each task holds, heaviest first. Each process
 *  counts once. A root counts itself even where the listing hasn't got it (Windows has no `ps`). */
export function sumMemory(held: HeldProcesses): { totalBytes: number; tasks: TaskMemory[] } {
  const counted = new Set<number>();
  const take = (rootPid: number, below: Iterable<number>): number => {
    let bytes = 0;
    for (const pid of [rootPid, ...below]) {
      if (counted.has(pid)) continue;
      counted.add(pid);
      bytes += held.bytesByPid.get(pid) ?? 0;
    }
    return bytes;
  };

  const tasks = held.sessions.map(({ taskId, name, pid }) => ({
    taskId,
    name,
    bytes: take(pid, held.ownership.task(pid).pids),
  }));
  let totalBytes = tasks.reduce((sum, t) => sum + t.bytes, 0);
  // After the sessions, so what a task holds counts as its task when this Dash is part of it.
  // Electron's own processes are listed for any outside main's tree (all of them on
  // Windows, where there is no tree).
  for (const pid of held.dashPids) totalBytes += take(pid, held.ownership.below(pid));
  tasks.sort((a, b) => b.bytes - a.bytes);
  return { totalBytes, tasks };
}

export interface SystemReportInput {
  at: number;
  metric: MemoryMetric;
  /** The `ps` listing; empty where there is no `ps`. */
  rows: readonly ProcRow[];
  bytesByPid: ReadonlyMap<number, number>;
  sessions: HeldProcesses['sessions'];
  ownership: ProcessOwnership;
  totalBytes: number;
  tasks: readonly TaskMemory[];
  machine: MachineMemory | null;
  pressure: MemoryPressure | null;
  thresholdBytes: number;
  cpu: SystemReport['cpu'];
}

export function buildSystemReport(input: SystemReportInput): SystemReport {
  const { rows, bytesByPid, totalBytes, thresholdBytes, pressure } = input;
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
      const processes = taskProcesses(
        rows,
        input.ownership.task(pid),
        bytesByPid,
        PROCESSES_PER_TASK,
      );
      return [{ taskId, name, memoryBytes: bytes, processes }];
    }),
  };
}

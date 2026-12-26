/** What `dashctl system` reads, built from one health measurement. Pure, so the
 *  figures are tested without a process table. */
import {
  healthLevel,
  type MachineMemory,
  type MemoryMetric,
  type MemoryPressure,
  type SystemReport,
  type TaskHealth,
  type TaskLabel,
  type TaskMemory,
  type TaskProcess,
} from '@shared/systemHealth';
import type { PortsByPid } from './listeningPorts';
import { taskProcesses, type ProcRow } from './processTree';
import type { Detached, ProcessOwnership } from './taskOwnership';

/** What runs on its own of one task, whether or not its session runs. */
export type TaskDetached = TaskLabel & Detached;

interface HeldProcesses {
  /** When the listing was read. */
  at: number;
  rows: readonly ProcRow[];
  bytesByPid: ReadonlyMap<number, number>;
  /** Live task sessions, by their supervisor pid. */
  sessions: readonly { taskId: string; name: string; pid: number }[];
  /** Whether `bytesByPid` is in a metric to flag a process by (`Measurement.flagsProcesses`). */
  flagsProcesses: boolean;
  /** What each session, and Dash, holds of the listing. */
  ownership: ProcessOwnership;
  /** What of the listing runs on its own, by task: in no figure. */
  detached: readonly TaskDetached[];
  /** What they listen on, where this reading asked. */
  portsByPid: PortsByPid;
  /** Main, then Electron's other processes. */
  dashPids: readonly number[];
}

/** Dash and every session together, and what each task holds, heaviest first. Each process
 *  counts once. A root counts itself even where the listing hasn't got it (Windows has no `ps`). */
export function sumMemory(
  held: Omit<HeldProcesses, 'at' | 'rows' | 'flagsProcesses' | 'detached' | 'portsByPid'>,
): {
  totalBytes: number;
  tasks: TaskMemory[];
} {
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

/** Everything each task started: `tasks`, those with a session, as they come, then those that
 *  only left something running. */
function tasksWithProcesses(
  tasks: readonly TaskMemory[],
  {
    at,
    rows,
    bytesByPid,
    sessions,
    ownership,
    detached,
    portsByPid,
    flagsProcesses,
  }: Omit<HeldProcesses, 'dashPids'>,
): (TaskLabel & { bytes: number | null; processes: TaskProcess[] })[] {
  const pids = new Map(sessions.map((s) => [s.taskId, s.pid]));
  const alone = new Map(detached.map((d) => [d.taskId, d]));
  const inSession = new Set(tasks.map((t) => t.taskId));
  const processesOf = (taskId: string) => {
    const pid = pids.get(taskId);
    const owned = pid === undefined ? undefined : ownership.task(pid);
    return taskProcesses(rows, { owned, detached: alone.get(taskId) }, bytesByPid, {
      now: at,
      flag: flagsProcesses,
      portsByPid,
      endCountOf: (top, isDetached) =>
        ownership.endable([top], isDetached ? null : (pid ?? null)).size,
    });
  };
  return [
    ...tasks.map((t) => ({ ...t, archived: false })),
    ...detached
      .filter((d) => !inSession.has(d.taskId))
      .map(({ taskId, name, archived }) => ({ taskId, name, archived, bytes: null })),
  ].map((t) => ({ ...t, processes: processesOf(t.taskId) }));
}

/** `tasks` for the health icon's snapshot, each with its processes left running, and any other
 *  task that has one. */
export function withLeftRunning(
  tasks: readonly TaskMemory[],
  held: Omit<HeldProcesses, 'dashPids'>,
): TaskHealth[] {
  return tasksWithProcesses(tasks, held)
    .map(({ processes, ...task }) => ({
      ...task,
      leftRunning: processes.filter((p) => p.leftRunning),
    }))
    .filter((t) => t.bytes !== null || t.leftRunning.length > 0);
}

export interface SystemReportInput {
  at: number;
  metric: MemoryMetric;
  /** The `ps` listing; empty where there is no `ps`. */
  rows: readonly ProcRow[];
  bytesByPid: ReadonlyMap<number, number>;
  sessions: HeldProcesses['sessions'];
  unlistedHomes: number;
  flagsProcesses: boolean;
  ownership: ProcessOwnership;
  detached: HeldProcesses['detached'];
  portsByPid: PortsByPid;
  totalBytes: number;
  tasks: readonly TaskMemory[];
  machine: MachineMemory | null;
  pressure: MemoryPressure | null;
  thresholdBytes: number;
  cpu: SystemReport['cpu'];
}

export function buildSystemReport(input: SystemReportInput): SystemReport {
  const { rows, totalBytes, thresholdBytes, pressure } = input;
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
    unlistedHomes: input.unlistedHomes,
    // A session with no process (it just ended, or there is no `ps`) uses nothing known.
    tasks: tasksWithProcesses(input.tasks, input)
      .filter((t) => t.processes.length > 0 || running.has(pids.get(t.taskId) ?? 0))
      .map(({ bytes, ...task }) => ({ ...task, memoryBytes: bytes })),
  };
}

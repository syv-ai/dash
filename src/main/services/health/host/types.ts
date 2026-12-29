import type { MemoryMetric } from '@shared/systemHealth';
import type { ProcessTags } from '../taskOwnership';

/** One process of a listing. Its pid and start time together are its identity: a pid is
 *  given again, and a process can rewrite its command. */
export interface ProcRow {
  pid: number;
  ppid: number;
  /** Resident set size in KiB, as `ps` prints it. */
  rssKb: number;
  /** When it started (ms), to the second. */
  startedAt: number;
  /** Whether it leads a kernel session (`setsid`): only the process itself can become a leader,
   *  and none can stop being one. */
  leadsSession: boolean;
  /** Its process group's id: a child is in its parent's until it makes one, and keeps it when the
   *  parent ends. */
  pgid?: number;
  /** Its kernel session's id: on Linux only, macOS prints none. */
  sid?: number;
  command: string;
}

/** The TCP ports each process listens on. */
export type PortsByPid = ReadonlyMap<number, readonly number[]>;

/** What each process holds, and what was measured. */
export interface ProcessMemory {
  metric: MemoryMetric;
  bytesByPid: Map<number, number>;
}

/** What Dash asks an operating system about the processes that run: one per platform. */
export interface ProcessHost {
  /** Whether there is a list to be had at all. Where there is none, `list` rejects. */
  readonly canList: boolean;
  /** Every process that runs. */
  list(): Promise<ProcRow[]>;
  /** What the processes of `rows` hold: at least `rootPids` and all under them. */
  memoryOf(rows: readonly ProcRow[], rootPids: readonly number[]): Promise<ProcessMemory>;
  /** The task each of `pids` was started for. Rejects when it can't be read; an error holds no
   *  environment. */
  tagsOf(pids: ReadonlySet<number>, userData: string): Promise<ProcessTags>;
  /** The TCP ports each of `pids` listens on. */
  portsOf(pids: ReadonlySet<number>): Promise<PortsByPid>;
}

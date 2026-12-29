import type { MemoryMetric } from '@shared/systemHealth';
import { ExpectedError } from '@shared/caught';
import type { ProcessTags } from '../taskOwnership';

/** One process of a listing. Its pid and start time together are its identity: a pid is
 *  given again, and a process can rewrite its command. */
export interface ProcRow {
  pid: number;
  /** Its parent, where that still runs or another process took it in: pid 1 or a subreaper, 0 on
   *  Windows, where none does. */
  ppid: number;
  /** The pid of the parent that has ended, on Windows only. */
  orphanOf?: number;
  /** Resident set size in KiB, as `ps` prints it. */
  rssKb: number;
  /** What it holds that no other process shares, in bytes: on Windows only. */
  privateBytes?: number;
  /** When it started (ms), to the second. */
  startedAt: number;
  /** Whether two readings of `startedAt` are always equal: on Windows, which gives a pid again
   *  within the second. */
  isStartExact?: true;
  /** Whether it leads a kernel session (`setsid`): only the process itself can become a leader,
   *  and none can stop being one. None does on Windows. */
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

/** The machine took too long to answer, or stopped midway: it may have a list all the same. */
export class UnfinishedProcessList extends ExpectedError {}

/** What Dash asks an operating system about the processes that run: one per platform. */
export interface ProcessHost {
  /** Every process that runs; null where the machine gives no list. Rejects when a read failed. */
  list(): Promise<ProcRow[] | null>;
  /** What the processes of `rows` hold: at least `rootPids` and all under them. */
  memoryOf(rows: readonly ProcRow[], rootPids: readonly number[]): Promise<ProcessMemory>;
  /** The task each of `pids` was started for. Rejects when it can't be read; an error holds no
   *  environment. */
  tagsOf(pids: ReadonlySet<number>, userData: string): Promise<ProcessTags>;
  /** The TCP ports each of `pids` listens on. */
  portsOf(pids: ReadonlySet<number>): Promise<PortsByPid>;
  /** Which of `pids`, as `rows` lists them, have a window that ending them would close unasked,
   *  with what isn't saved in it; also those it can't tell of. Not there where a signal asks. */
  windowsOf?(rows: readonly ProcRow[], pids: ReadonlySet<number>): Promise<ReadonlySet<number>>;
}

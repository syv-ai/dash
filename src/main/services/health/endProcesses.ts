/** Ending the processes a task's session started: the one place Dash signals a process
 *  it didn't start itself, so every doubt here means it signals nothing. */
import { listProcessesToSignal } from './processListing';
import {
  childrenFirst,
  inSameSession,
  orphanedSince,
  stillRunning,
  topmost,
  type ProcRow,
} from './processTree';
import { isClaudesOwn, type ProcessOwnership } from './taskOwnership';

/** What a process asked to end gets before it is killed, as a terminal's does (`gracefulKillProc`). */
const TERM_GRACE_MS = 3_000;
/** How long a killed one may take to go. */
const KILL_GRACE_MS = 1_000;
/** How long what a task started apart gets to end by itself, as a terminal's does with its Dash. */
const APART_GRACE_MS = 1_000;
const POLL_MS = 250;

/** Signals each process; one that is gone, or another user's (a `sudo`), is passed over. */
function signalAll(processes: readonly ProcRow[], signal: NodeJS.Signals): void {
  for (const { pid, command } of processes) {
    // A process keeps its pid and start time when it turns into another program.
    if (isClaudesOwn(command)) continue;
    try {
      process.kill(pid, signal);
    } catch (err) {
      const { code } = err as NodeJS.ErrnoException;
      if (code !== 'ESRCH') console.warn(`[SystemHealth] could not end ${pid}: ${code}`);
    }
  }
}

/** Waits up to `ms` for all of them to end: those that still run, and the listing that says so. */
async function outlasting(
  processes: readonly ProcRow[],
  ms: number,
): Promise<{ left: ProcRow[]; rows: ProcRow[] }> {
  const deadline = Date.now() + ms;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    // By the listing: on Linux `kill(pid, 0)` also finds a zombie, which has ended.
    const rows = await listProcessesToSignal();
    const left = stillRunning(processes, rows);
    if (left.length === 0 || Date.now() >= deadline) return { left, rows };
  }
}

/** What to end, and what tells whose a process is, in any listing. */
export interface Ending {
  /** The listing the rest was read from, just made. */
  rows: readonly ProcRow[];
  /** An answer of `endable`'s for `rows`. */
  targets: ReadonlySet<number>;
  /** What the task had started that is no target, from before. */
  known?: readonly ProcRow[];
  sessionPid: number;
  ownershipOf: (rows: readonly ProcRow[]) => ProcessOwnership;
}

/** SIGTERM, then SIGKILL to those still there after the grace and to what is under them by then.
 *  Returns what runs even so, and what the second listing shows running apart from it. */
async function endTargets({ rows, targets, sessionPid, ownershipOf }: Ending): Promise<{
  failed: ProcRow[];
  apart: ProcRow[];
}> {
  if (targets.size === 0) return { failed: [], apart: [] };
  const asked = childrenFirst(rows, targets);
  signalAll(asked, 'SIGTERM');
  const grace = await outlasting(asked, TERM_GRACE_MS);
  if (grace.left.length === 0) {
    return { failed: orphanedSince(rows, asked, grace.rows), apart: [] };
  }
  const ownership = ownershipOf(grace.rows);
  const stubborn = ownership.endable(
    inSameSession(asked, grace.left).map((r) => r.pid),
    sessionPid,
  );
  const killed = childrenFirst(grace.rows, stubborn);
  signalAll(killed, 'SIGKILL');
  const watched = [...killed, ...grace.left.filter((r) => !stubborn.has(r.pid))];
  const end = await outlasting(watched, KILL_GRACE_MS);
  const apart = ownership.leftApart(stubborn);
  return {
    failed: [...end.left, ...orphanedSince(rows, [...asked, ...killed], end.rows)],
    apart: grace.rows.filter((r) => apart.has(r.pid)),
  };
}

/** Ends `targets`, each process before its parent. Returns those that run even then, with what
 *  they started meanwhile and Dash can't reach; and, of what the task started and Dash doesn't
 *  end, the topmost of each branch that goes on. Throws when it can't list them. */
export async function endProcesses(
  ending: Ending,
): Promise<{ failed: ProcRow[]; apart: ProcRow[] }> {
  const { rows, targets, known = [], ownershipOf } = ending;
  const { failed, apart } = await endTargets(ending);
  const said = new Set(failed.map((r) => r.pid));
  const before = ownershipOf(rows).leftApart(
    targets,
    known.map((r) => r.pid),
  );
  const candidates = new Map(
    [...rows.filter((r) => before.has(r.pid)), ...apart].map((r) => [r.pid, r]),
  );
  if (candidates.size === 0) return { failed, apart: [] };
  const outlived = await outlasting([...candidates.values()], APART_GRACE_MS);
  // Asked again: a session may have started under one since.
  const told = ownershipOf(outlived.rows).leftApart(
    new Set(),
    outlived.left.map((r) => r.pid),
  );
  const left = outlived.left.filter((r) => told.has(r.pid) && !said.has(r.pid));
  return { failed, apart: topmost(left) };
}

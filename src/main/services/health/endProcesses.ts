/** Ending the processes a task's session started: the one place Dash signals a process
 *  it didn't start itself, so every doubt here means it signals nothing. */
import { caught } from '@shared/caught';
import { IpcError } from '@main/utils/errors';
import { processHost, type ProcRow } from './host';
import { listProcessesToSignal } from './processListing';
import { programOf } from './program';
import { childrenFirst, inSameSession, orphanedSince, stillRunning, topmost } from './processTree';
import { isClaudesOwn, type ProcessOwnership } from './taskOwnership';
import { childIndex, descend } from './treeWalk';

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
      if (code !== 'ESRCH') caught('systemHealth.signal', err, `${pid} was not ended`);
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

/** The topmost installed apps among `pids`. */
function topApps(rows: readonly ProcRow[], pids: ReadonlySet<number>): number[] {
  const held = rows.filter((r) => pids.has(r.pid));
  const children = childIndex(held);
  const apps = held.filter((r) => programOf(r.command).isApp).map((r) => r.pid);
  const under = descend(
    children,
    apps.flatMap((pid) => children.get(pid) ?? []),
  );
  return apps.filter((pid) => !under.has(pid));
}

/** What to end of `targets`, and the listing to end it by: what has a window of its own, and all
 *  that is under it, goes in `windowed` instead. The question takes a while, in which a process can
 *  end and its pid go to another, so where it is asked the listing is a new one, and only what runs
 *  in both counts. Throws when it can't tell. */
async function withoutWindows(
  rows: readonly ProcRow[],
  targets: ReadonlySet<number>,
  windowed: Map<number, ProcRow>,
): Promise<{ rows: readonly ProcRow[]; targets: ReadonlySet<number> }> {
  const host = processHost();
  if (!host.windowsOf || targets.size === 0) return { rows, targets };
  let owners: ReadonlySet<number>;
  try {
    owners = await host.windowsOf(rows, targets);
  } catch (err) {
    caught('systemHealth.windows', err, 'nothing was ended');
    throw new IpcError(
      'Dash could not tell whether it has a window open; try again',
      'UNAVAILABLE',
      { cause: err },
    );
  }
  const now = await listProcessesToSignal();
  const runningOf = (pids: ReadonlySet<number>) =>
    stillRunning(
      rows.filter((r) => pids.has(r.pid)),
      now,
    ).map((r) => r.pid);
  const running = runningOf(targets);
  const open = running.filter((pid) => owners.has(pid));
  // By both: what was under it may have lost the parent between them.
  const kept = new Set([
    ...runningOf(descend(childIndex(rows), open)),
    ...descend(childIndex(now), open),
  ]);
  for (const r of now) if (kept.has(r.pid)) windowed.set(r.pid, r);
  return { rows: now, targets: new Set(running.filter((pid) => !kept.has(pid))) };
}

/** What to end, and what tells whose a process is, in any listing. */
export interface Ending {
  /** The listing the rest was read from, just made. */
  rows: readonly ProcRow[];
  /** An answer of `endable`'s for `rows`. */
  targets: ReadonlySet<number>;
  /** Null for what runs on its own. */
  sessionPid: number | null;
  ownershipOf: (rows: readonly ProcRow[]) => ProcessOwnership;
  /** What was read while the session still ran, when that was before `rows`. */
  earlier?: {
    rows: readonly ProcRow[];
    /** What Dash might end then, by now ended or not. */
    processes: readonly ProcRow[];
    /** Of all the task had started then, what still runs. */
    running: readonly ProcRow[];
  };
}

/** SIGTERM, then SIGKILL to those still there after the grace and to what is under them by then.
 *  Of an app that ran on its own, the app alone is asked, and nothing of it is killed: it may be
 *  waiting for the person to save their work, in a window that is a process under it.
 *  Returns what runs even so, of those the apps apart (`open`), what was signalled, what the
 *  second listing shows running apart from it, and the last listing. */
async function endTargets(
  { rows, targets, sessionPid, ownershipOf }: Ending,
  windowed: Map<number, ProcRow>,
): Promise<{
  stuck: ProcRow[];
  open: ProcRow[];
  signalled: ProcRow[];
  apart: ProcRow[];
  now: readonly ProcRow[];
}> {
  if (targets.size === 0) return { stuck: [], open: [], signalled: [], apart: [], now: rows };
  const all = childrenFirst(rows, targets);
  const children = childIndex(rows);
  const apps = sessionPid === null ? topApps(rows, targets) : [];
  /** What each app holds, itself included. */
  const held = new Map(apps.map((pid) => [pid, descend(children, [pid])]));
  const inApp = (pid: number) => [...held.values()].some((pids) => pids.has(pid));
  const asked = all.filter((r) => held.has(r.pid) || !inApp(r.pid));
  signalAll(asked, 'SIGTERM');
  const grace = await outlasting(all, TERM_GRACE_MS);
  if (grace.left.length === 0) {
    return { stuck: [], open: [], signalled: all, apart: [], now: grace.rows };
  }
  const { rows: now, targets: stubborn } = await withoutWindows(
    grace.rows,
    ownershipOf(grace.rows).endable(
      inSameSession(all, grace.left).map((r) => r.pid),
      sessionPid,
    ),
    windowed,
  );
  const left = stillRunning(grace.left, now);
  // An app's own by both listings: once it has quit, what it had started stands alone.
  const childrenNow = childIndex(now);
  const appsNow = sessionPid === null ? topApps(now, stubborn) : [];
  const spared = descend(childrenNow, [
    ...left.filter((r) => inApp(r.pid)).map((r) => r.pid),
    ...appsNow,
  ]);
  const running = new Set(left.map((r) => r.pid));
  const quit = apps.filter((pid) => !running.has(pid));
  const underAppsNow = descend(
    childrenNow,
    appsNow.flatMap((pid) => childrenNow.get(pid) ?? []),
  );
  // What an app that has quit left behind is asked too, but for what another app under it holds.
  const orphaned = left.filter(
    (r) =>
      stubborn.has(r.pid) &&
      !underAppsNow.has(r.pid) &&
      quit.some((app) => held.get(app)?.has(r.pid)),
  );
  signalAll(orphaned, 'SIGTERM');
  const killed = childrenFirst(now, stubborn).filter((r) => !spared.has(r.pid));
  signalAll(killed, 'SIGKILL');
  const watched = [...killed, ...left.filter((r) => !stubborn.has(r.pid) || spared.has(r.pid))];
  const end = await outlasting(watched, KILL_GRACE_MS);
  const apart = ownershipOf(now).leftApart(stubborn);
  return {
    stuck: end.left.filter((r) => !spared.has(r.pid)),
    open: end.left.filter((r) => spared.has(r.pid)),
    signalled: [...all, ...killed],
    apart: now.filter((r) => apart.has(r.pid)),
    now: end.rows,
  };
}

/** Ends `targets`, each process before its parent. Returns those that run even then, with what
 *  the task's processes started since and left to pid 1, where Dash can't reach it; the topmost of
 *  the apps that were asked to quit and haven't (`open`), and of those with a window nothing can
 *  ask (`windowed`); and, of what the task started and Dash doesn't end, the topmost of each branch
 *  that goes on. Throws when it can't list them. */
export async function endProcesses(
  ending: Ending,
): Promise<{ failed: ProcRow[]; open: ProcRow[]; windowed: ProcRow[]; apart: ProcRow[] }> {
  const { ownershipOf, earlier } = ending;
  const kept = new Map<number, ProcRow>();
  const { rows, targets } = await withoutWindows(ending.rows, ending.targets, kept);
  const { stuck, open, signalled, apart, now } = await endTargets(
    { ...ending, rows, targets },
    kept,
  );
  /** What was to end, ended by itself or by Dash. */
  const ended = [
    ...(earlier?.processes ?? []),
    ...ending.rows.filter((r) => ending.targets.has(r.pid) && !kept.has(r.pid)),
    ...signalled,
  ];
  const windowedIn = (listing: readonly ProcRow[]) =>
    topmost(stillRunning([...kept.values()], listing));
  /** Without what is, or runs, one of Claude Code's sessions, by `listing`. */
  const tellable = (listing: readonly ProcRow[], some: readonly ProcRow[]): ProcRow[] => {
    const told = ownershipOf(listing).leftApart(
      new Set(),
      some.map((r) => r.pid),
    );
    return some.filter((r) => told.has(r.pid));
  };
  const orphans = (listing: readonly ProcRow[]): ProcRow[] =>
    tellable(listing, orphanedSince(earlier?.rows ?? ending.rows, ended, listing));
  const before = ownershipOf(rows).leftApart(
    targets,
    stillRunning(earlier?.running ?? [], rows).map((r) => r.pid),
  );
  const candidates = new Map(
    [...rows.filter((r) => before.has(r.pid)), ...apart, ...orphans(now)]
      .filter((r) => !kept.has(r.pid))
      .map((r) => [r.pid, r]),
  );
  if (candidates.size === 0) {
    return { failed: stuck, open: topmost(open), windowed: windowedIn(now), apart: [] };
  }
  // Many end by themselves, as a clean-up does.
  const outlived = await outlasting([...candidates.values()], APART_GRACE_MS);
  const failed = [...stuck, ...orphans(outlived.rows)];
  const said = new Set(failed.map((r) => r.pid));
  // Asked again: a session may have started under one since.
  const left = tellable(outlived.rows, outlived.left).filter((r) => !said.has(r.pid));
  return {
    failed,
    open: topmost(stillRunning(open, outlived.rows)),
    windowed: windowedIn(outlived.rows),
    apart: topmost(left),
  };
}

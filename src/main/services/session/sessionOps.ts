import { IpcError } from '@main/utils/errors';

/** A task session lifecycle operation, as `sessionOps` orders them. */
export type SessionOpKind = 'start' | 'stop' | 'remove' | 'restart';

interface Op<S> {
  kind: SessionOpKind;
  /** Settles with the op, never rejects: what the next op waits on. */
  settled: Promise<void>;
  /** A start's own result, which a later start joins. */
  start?: Promise<S>;
}

const noop = () => {};

/**
 * One serial queue of session lifecycle operations per task, so no two of
 * them interleave across their awaits (races M1–M3).
 *
 * - `start` joins a start in flight (a pane and the control API at once
 *   dispatch one job), but waits behind a stop, remove or restart.
 * - `queueStart` waits behind everything, then is a start a later `start`
 *   joins (a restart-and-start, whose pane re-attaches into it).
 * - `run` (stop, remove, restart) waits for whatever is in flight, so it reads
 *   the job id a start in flight is about to record. Its wait on a start is
 *   bounded by `waitCapMs`, the start's own timeout: a stuck start must not
 *   hold a delete forever.
 * - `isRemoving` is a tombstone: true from a remove's call until it settles,
 *   so a hook from the dying session can't bring the task back (race M4).
 *
 * `S` is what every start of a task resolves to.
 */
export function createSessionOps<S>(opts: { waitCapMs: number }) {
  const tails = new Map<string, Op<S>>();
  /** Per task, the removes called and not yet settled. */
  const removing = new Map<string, number>();

  function trackRemoval(taskId: string, result: Promise<unknown>): void {
    removing.set(taskId, (removing.get(taskId) ?? 0) + 1);
    const done = () => {
      const left = (removing.get(taskId) ?? 1) - 1;
      if (left > 0) removing.set(taskId, left);
      else removing.delete(taskId);
    };
    void result.then(done, done);
  }

  function behind(prev: Op<S> | undefined, kind: SessionOpKind): Promise<void> {
    if (!prev) return Promise.resolve();
    if (prev.kind !== 'start' || kind === 'start') return prev.settled;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, opts.waitCapMs);
      void prev.settled.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  function enqueue<T>(taskId: string, kind: SessionOpKind, work: () => Promise<T>) {
    const result = behind(tails.get(taskId), kind).then(work);
    const op: Op<S> = { kind, settled: result.then(noop, noop) };
    tails.set(taskId, op);
    void op.settled.then(() => {
      if (tails.get(taskId) === op) tails.delete(taskId);
    });
    return { op, result };
  }

  function queueStart(taskId: string, work: () => Promise<S>): Promise<S> {
    const { op, result } = enqueue(taskId, 'start', work);
    op.start = result;
    return result;
  }

  return {
    start(taskId: string, work: () => Promise<S>): Promise<S> {
      return tails.get(taskId)?.start ?? queueStart(taskId, work);
    },
    queueStart,
    run<T>(taskId: string, kind: Exclude<SessionOpKind, 'start'>, work: () => Promise<T>) {
      const { result } = enqueue(taskId, kind, work);
      if (kind === 'remove') trackRemoval(taskId, result);
      return result;
    },
    isRemoving: (taskId: string): boolean => removing.has(taskId),
    /** Forget every queue (tests, between cases). */
    reset(): void {
      tails.clear();
      removing.clear();
    },
  };
}

/** A start whose PTY was killed while it awaited: nothing may spawn for it. */
export class SupersededStartError extends IpcError {
  constructor(id: string) {
    super(`The terminal ${id} was closed while it started`, 'CANCELLED');
    this.name = 'SupersededStartError';
  }
}

/**
 * Per PTY id, which start is still wanted. A start reads `current(id)` before
 * its first await and calls `assertWanted` after its last; a kill in between
 * (`supersede`) makes it throw instead of spawning a client nobody owns
 * (race M1). The kill bumps the id whether or not a PTY exists yet, which is
 * the point: the start has not made one.
 */
export function createStartIntents() {
  let seq = 0;
  const latest = new Map<string, number>();
  return {
    current: (id: string): number => latest.get(id) ?? 0,
    supersede(id: string): void {
      latest.set(id, ++seq);
    },
    assertWanted(id: string, intent: number): void {
      if ((latest.get(id) ?? 0) !== intent) throw new SupersededStartError(id);
    },
  };
}

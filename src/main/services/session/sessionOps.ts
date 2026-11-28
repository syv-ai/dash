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

/** A start that ran past its deadline (sessionOps' `startDeadlineMs`). */
export class StartDeadlineError extends Error {
  constructor(ms: number) {
    super(`The session start took longer than ${Math.round(ms / 1000)} s`);
    this.name = 'StartDeadlineError';
  }
}

/**
 * One serial queue of session lifecycle operations per task, so no two of
 * them interleave across their awaits (races M1–M3).
 *
 * - `start` joins a start in flight (a pane and the control API at once
 *   dispatch one job), but waits behind a stop, remove or restart.
 * - `queueStart` waits behind everything, then is a start a later `start`
 *   joins (a restart-and-start, whose pane re-attaches into it). It may take
 *   a longer deadline of its own, for work that does more than a start.
 * - `run` (stop, remove, restart) waits for whatever is in flight, so it reads
 *   the job id a start in flight is about to record.
 * - A start has one deadline, `startDeadlineMs` from when its work begins: its
 *   `signal` aborts then (the CLI calls it passes it to are killed) and it
 *   rejects with StartDeadlineError. So a start always settles, and nothing
 *   queued behind it ever needs to stop waiting: no two starts of a task run
 *   at once, and a stop always sees the job a start recorded. Work that lands
 *   anyway after its signal aborted must undo itself, not record anything.
 * - `isRemoving` is a tombstone: true from a remove's call until it settles,
 *   so a hook from the dying session can't bring the task back (race M4).
 *
 * `S` is what every start of a task resolves to.
 */
export function createSessionOps<S>(opts: { startDeadlineMs: number }) {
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

  function enqueue<T>(taskId: string, kind: SessionOpKind, work: () => Promise<T>) {
    const result = (tails.get(taskId)?.settled ?? Promise.resolve()).then(work);
    const op: Op<S> = { kind, settled: result.then(noop, noop) };
    tails.set(taskId, op);
    void op.settled.then(() => {
      if (tails.get(taskId) === op) tails.delete(taskId);
    });
    return { op, result };
  }

  /** Run a start's work under its deadline. */
  function withDeadline(work: (signal: AbortSignal) => Promise<S>, ms: number): Promise<S> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new StartDeadlineError(ms);
        controller.abort(err);
        reject(err);
      }, ms);
    });
    return Promise.race([work(controller.signal), deadline]).finally(() => clearTimeout(timer));
  }

  function queueStart(
    taskId: string,
    work: (signal: AbortSignal) => Promise<S>,
    { deadlineMs = opts.startDeadlineMs }: { deadlineMs?: number } = {},
  ): Promise<S> {
    const { op, result } = enqueue(taskId, 'start', () => withDeadline(work, deadlineMs));
    op.start = result;
    return result;
  }

  return {
    start(taskId: string, work: (signal: AbortSignal) => Promise<S>): Promise<S> {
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

/** One PTY start in flight, from `begin` to `end`. */
export interface StartIntent {
  readonly id: string;
  superseded: boolean;
}

/**
 * Per PTY id, the starts in flight and whether each is still wanted. A start
 * calls `begin(id)` before its first await, `assertWanted` after its last and
 * `end` when it is done; a kill in between (`supersede`) makes it throw
 * instead of spawning a client nobody owns (race M1). A kill marks the id's
 * starts whether or not a PTY exists yet, which is the point: the start has
 * not made one. Only starts in flight are kept.
 */
export function createStartIntents() {
  const pending = new Map<string, Set<StartIntent>>();
  return {
    begin(id: string): StartIntent {
      const intent: StartIntent = { id, superseded: false };
      const set = pending.get(id) ?? new Set();
      set.add(intent);
      pending.set(id, set);
      return intent;
    },
    end(intent: StartIntent): void {
      const set = pending.get(intent.id);
      set?.delete(intent);
      if (set?.size === 0) pending.delete(intent.id);
    },
    supersede(id: string): void {
      for (const intent of pending.get(id) ?? []) intent.superseded = true;
    },
    assertWanted(intent: StartIntent): void {
      if (intent.superseded) throw new SupersededStartError(intent.id);
    },
    /** How many PTY ids have a start in flight. */
    inFlight: (): number => pending.size,
  };
}

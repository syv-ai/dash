/**
 * A terminal session's lifecycle state: which async operation is current,
 * whether the session is disposed, busy or connected to its PTY. A run asks
 * its token whether it is still current after every await.
 *
 * Two clocks:
 * - **The pane generation**, for what draws into a pane (attach, respawn,
 *   reattach). A later pane op, a reconnect and a detach move it: an earlier
 *   pane op is over (`current` goes false), DOM half and all.
 * - **The PTY epoch**, for who owns the PTY. A restart moves it: an attach
 *   whose PTY start it overtook drops that start's result (`ptyCurrent` goes
 *   false) but still finishes its DOM half, once the restart has settled.
 *
 * A restart or reconnect is never superseded, only disposed: one that stopped
 * halfway would leave its PTY killed and never started. A restart is
 * single-flight instead (`single`), and an attach waits for one in flight
 * (`settled`). Dispose makes every token stale.
 */
export type LifecycleOp = 'attach' | 'restart' | 'respawn' | 'reattach' | 'reconnect';

export interface OpToken {
  readonly op: LifecycleOp;
  /** False once a later op superseded it or the session was disposed. */
  readonly current: boolean;
  /** `current`, and no restart began since: a PTY start of this op may still be used. */
  readonly ptyCurrent: boolean;
}

const PANE_OPS: ReadonlySet<LifecycleOp> = new Set(['attach', 'respawn', 'reattach']);

/** How long an attach waits for a restart in flight: main's restart deadline. */
export const RESTART_WAIT_MS = 175_000;

export class SessionLifecycle {
  private paneGeneration = 0;
  private ptyEpoch = 0;
  private _disposed = false;
  private _ptyStarted = false;
  private readonly flights = new Map<LifecycleOp, Promise<void>>();
  /** After a restart, until the session is ready: the pane shows its overlay. A detach clears it. */
  awaitingReady = false;
  /** Re-attaching on its own after Dash cycled the session. */
  reconnecting = false;

  /** `onStarted` hears each time the session connects to its PTY. */
  constructor(private readonly onStarted: () => void = () => {}) {}

  begin(op: LifecycleOp): OpToken {
    if (op === 'restart') this.ptyEpoch++;
    else if (op === 'reconnect' || PANE_OPS.has(op)) this.paneGeneration++;
    const pane = PANE_OPS.has(op);
    const generation = this.paneGeneration;
    const epoch = this.ptyEpoch;
    const current = () => !this._disposed && (!pane || generation === this.paneGeneration);
    const ptyCurrent = () => current() && (op === 'restart' || epoch === this.ptyEpoch);
    return {
      op,
      get current() {
        return current();
      },
      get ptyCurrent() {
        return ptyCurrent();
      },
    };
  }

  /** Runs `run` unless an `op` is in flight, in which case the caller joins that one. */
  single(op: LifecycleOp, run: () => Promise<void>): Promise<void> {
    const flying = this.flights.get(op);
    if (flying) return flying;
    const flight = run().finally(() => {
      if (this.flights.get(op) === flight) this.flights.delete(op);
    });
    this.flights.set(op, flight);
    return flight;
  }

  /** The `op` in flight through `single`, if any. */
  inFlight(op: LifecycleOp): Promise<void> | undefined {
    return this.flights.get(op);
  }

  /** Resolves once no `op` is in flight, or after `timeoutMs` at most. */
  async settled(op: LifecycleOp, timeoutMs: number): Promise<void> {
    const flight = this.flights.get(op);
    if (!flight) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)));
    await Promise.race([Promise.allSettled([flight]), timeout]);
    clearTimeout(timer);
  }

  /** Moves whenever a pane op begins or the pane lets go: compare two reads to tell whether one did. */
  get paneMark(): number {
    return this.paneGeneration;
  }

  /** The pane let go of the session: a pane op in flight goes stale, the overlay is done. */
  detach(): void {
    this.paneGeneration++;
    this.awaitingReady = false;
  }

  dispose(): void {
    this._disposed = true;
  }

  get disposed(): boolean {
    return this._disposed;
  }

  /** Connected to (or done trying to start) its PTY. */
  get ptyStarted(): boolean {
    return this._ptyStarted;
  }

  /** Set by a run, and only while its op owns the PTY. */
  setStarted(token: OpToken, started: boolean): void {
    if (!token.ptyCurrent) return;
    const connected = started && !this._ptyStarted;
    this._ptyStarted = started;
    if (connected) this.onStarted();
  }

  /** The PTY or its attach client exited, or its start was cancelled: the next attach starts it again. */
  stopped(): void {
    this._ptyStarted = false;
  }

  /** A restart in flight, its ready still to come, or a reconnect holds the session. */
  get busy(): boolean {
    return this.flights.has('restart') || this.awaitingReady || this.reconnecting;
  }
}

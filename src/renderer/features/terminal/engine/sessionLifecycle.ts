/**
 * A terminal session's lifecycle state: which async operation is current,
 * whether the session is disposed, busy or connected to its PTY. A run asks
 * its token whether it is still current after every await.
 *
 * Two kinds of op:
 * - **Pane ops** (attach, respawn, reattach) draw into a pane. Any later op
 *   (a pane op, a restart, a reconnect) and a detach make an earlier pane op's
 *   token stale: one generation for all of them.
 * - **Holding ops** (restart, reconnect) keep the session alive across a pane
 *   coming and going. Only dispose makes their token stale: an attach that
 *   superseded a restart halfway would leave its PTY killed and never
 *   started. A restart is single-flight instead (`single`), and an attach
 *   waits for one in flight (`inFlight`).
 *
 * Dispose makes every token stale.
 */
export type LifecycleOp = 'attach' | 'restart' | 'respawn' | 'reattach' | 'reconnect';

export interface OpToken {
  readonly op: LifecycleOp;
  /** False once a later op superseded it or the session was disposed. */
  readonly current: boolean;
}

const PANE_OPS: ReadonlySet<LifecycleOp> = new Set(['attach', 'respawn', 'reattach']);

export class SessionLifecycle {
  private generation = 0;
  private _disposed = false;
  private _ptyStarted = false;
  private readonly flights = new Map<LifecycleOp, Promise<void>>();
  /** After a restart, until the session is ready: the pane shows its overlay. A detach clears it. */
  awaitingReady = false;
  /** Re-attaching on its own after Dash cycled the session. */
  reconnecting = false;

  begin(op: LifecycleOp): OpToken {
    const mine = ++this.generation;
    const pane = PANE_OPS.has(op);
    const current = () => !this._disposed && (!pane || mine === this.generation);
    return {
      op,
      get current() {
        return current();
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

  /** The pane let go of the session: a pane op in flight goes stale, the overlay is done. */
  detach(): void {
    this.generation++;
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

  /** Set by a run, and only while its op is current. */
  setStarted(token: OpToken, started: boolean): void {
    if (token.current) this._ptyStarted = started;
  }

  /** The PTY or its attach client exited: the next attach starts it again. */
  stopped(): void {
    this._ptyStarted = false;
  }

  /** A restart in flight, its ready still to come, or a reconnect holds the session. */
  get busy(): boolean {
    return this.flights.has('restart') || this.awaitingReady || this.reconnecting;
  }
}

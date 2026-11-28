/**
 * A terminal session's lifecycle state: which async operation is current,
 * whether the session is disposed, busy or connected to its PTY. The manager
 * asks a token whether it is still current after every await it guards.
 *
 * Today's rules, kept as they are: only an attach supersedes (a later attach
 * makes an earlier attach's token stale); a restart, respawn, reattach or
 * reconnect supersedes nothing and is never superseded. Dispose makes every
 * token stale.
 */
export type LifecycleOp = 'attach' | 'restart' | 'respawn' | 'reattach' | 'reconnect';

export interface OpToken {
  readonly op: LifecycleOp;
  /** False once a later op superseded it or the session was disposed. */
  readonly current: boolean;
}

export class SessionLifecycle {
  private attachGeneration = 0;
  private _disposed = false;
  /** A restart is in flight, until the session is ready (or the pane detaches). */
  restarting = false;
  /** Re-attaching on its own after Dash cycled the session. */
  reconnecting = false;
  /** Connected to (or done trying to start) its PTY. */
  ptyStarted = false;

  begin(op: LifecycleOp): OpToken {
    const generation = op === 'attach' ? ++this.attachGeneration : null;
    const current = () =>
      !this._disposed && (generation === null || generation === this.attachGeneration);
    return {
      op,
      get current() {
        return current();
      },
    };
  }

  /** The pane let go of the session. Today: a restart in flight stops counting as busy. */
  detach(): void {
    this.restarting = false;
  }

  dispose(): void {
    this._disposed = true;
  }

  get disposed(): boolean {
    return this._disposed;
  }

  /** An op that holds the session (a restart, a reconnect) is in flight. */
  get busy(): boolean {
    return this.restarting || this.reconnecting;
  }
}

/**
 * The async sequencing of a terminal session: attach, restart, respawn and
 * re-attach, as functions of its lifecycle, its PTY port and a host (the
 * session's xterm side). They hold every await, so the races between them are
 * here, and run in Node with fakes for the port and the host.
 */
import type { ChannelPort } from '@renderer/platform';
import { caught } from '@shared/caught';
import type { TerminalSnapshot } from '@shared/pty';
import { clackBlock } from './clackLines';
import { isPromptOnlySnapshot } from './snapshotFilter';
import { RESTART_WAIT_MS, type OpToken, type SessionLifecycle } from './sessionLifecycle';
import { basename } from '@shared/paths';
import { ptyTaskId } from '@shared/ptyIds';

/**
 * Why an agent pane shows no session. Its attach client exited (`exitCode`;
 * `reconnecting`: Dash cycled the session and the pane is re-attaching on its
 * own, no Re-attach needed; `failure`: why that re-attach got no session;
 * `pending`: main still restarts the session, past the wait for it), or
 * main cancelled its start (`reason: 'cancelled'`: a kill superseded it, so
 * nothing ran to exit).
 */
export type DetachedInfo =
  | {
      exitCode: number;
      reconnecting?: boolean;
      failure?: string;
      pending?: boolean;
      reason?: never;
    }
  | {
      reason: 'cancelled';
      exitCode?: never;
      reconnecting?: never;
      failure?: never;
      pending?: never;
    };

/** The calls to main a session and its runs make about its PTY (`session:attach`: a foreign session's). */
export type PtyPort = ChannelPort<
  | 'pty:start'
  | 'pty:startDirect'
  | 'pty:trustWorkspace'
  | 'pty:kill'
  | 'pty:restartSession'
  | 'pty:getSnapshot'
  | 'pty:listForTask'
  | 'session:attach',
  'pty:input' | 'pty:resize'
>;

/** What the runs ask of the session's xterm side. */
export interface SessionHost {
  readonly id: string;
  readonly cwd: string;
  readonly shellOnly: boolean;
  /** The PTY is main's (a service run): never spawn one here. */
  readonly mainOwned: boolean;
  /** A session started outside Dash, attached by job id. */
  readonly foreign: boolean;

  /** Shown in `container`: the held output written, the recency marked. */
  show(container: HTMLElement): void;
  /** xterm opened in (or moved back into) `container`, hidden until `reveal`, and its GPU renderer attached. */
  mount(container: HTMLElement): Promise<void>;
  /** Shows what `mount` hid; only the current attach does, so a stale one never shows its pane. */
  reveal(): void;
  /** Fits follow `container`'s size. */
  observe(container: HTMLElement): void;
  /** PTY output is buffered from here until `finishAttach`, and the grid sized to the pane. */
  bufferStartup(): void;
  write(data: string): void;
  activity(kind: 'attach' | 'output'): void;
  setDetached(info: DetachedInfo | null): void;
  /**
   * Starts (or attaches to) the agent session. `ok`: it got one (else it
   * wrote why). `cancelled`: a kill superseded it in main, and it wrote nothing.
   */
  startPty(): Promise<{ ok: boolean; isDirectSpawn: boolean; cancelled?: boolean }>;
  spawnSize(): { cols: number; rows: number };
  /** The attach's synchronous end: cursor, buffered output, listeners, the first fit. */
  finishAttach(
    result: { isDirectSpawn: boolean; showShellPlaceholder: boolean; autoFocus?: boolean },
    token: OpToken,
  ): void;

  /** A restart begins: ready re-armed, the pane told, output buffered, listeners dropped. */
  beginRestart(): void;
  resetTerminal(): void;
  connectPtyListeners(): void;
  dropPtyListeners(): void;
  flushBuffered(): void;
  armReadyFallback(): void;
  clearBuffer(): void;
  readonly container: HTMLElement | null;
}

/**
 * A start main cancelled (a kill superseded it): not started, and a pane that
 * still shows the session offers a fresh start; a pane that is gone says nothing.
 */
function cancelledStart(life: SessionLifecycle, host: SessionHost): void {
  life.stopped();
  if (host.container && !life.disposed) host.setDetached({ reason: 'cancelled' });
}

/**
 * Shows the session in `container` and connects it to its PTY, starting one
 * when it has none. A later pane op, a detach or a dispose ends it at its
 * next await. A restart that overtakes its PTY start takes the PTY over: the
 * attach drops what its start returned and, once the restart has settled,
 * still finishes the pane (fit, focus, listeners).
 */
export async function runAttach(
  life: SessionLifecycle,
  port: PtyPort,
  host: SessionHost,
  container: HTMLElement,
  opts?: { autoFocus?: boolean },
): Promise<void> {
  const token = life.begin('attach');
  if (life.disposed) return;
  host.show(container);
  await host.mount(container);
  // Superseded or disposed during the await
  if (!token.current) return;
  host.reveal();
  host.observe(container);
  const finish = (result: { isDirectSpawn: boolean; showShellPlaceholder: boolean }) =>
    host.finishAttach({ ...result, autoFocus: opts?.autoFocus }, token);
  // A restart in flight owns the PTY: wait for it (bounded), then attach to what it started.
  if (life.inFlight('restart')) {
    await life.settled('restart', RESTART_WAIT_MS);
    if (!token.current) return;
  }
  // A restart began since this attach did (during the mount or the wait): its
  // outcome stands, started, cancelled or still running. Starting here would
  // only bring up a second client whose result is dropped.
  if (!token.ptyCurrent) {
    finish({ isDirectSpawn: false, showShellPlaceholder: false });
    return;
  }

  /**
   * After a PTY await: whether the attach stops here. Superseded or disposed,
   * it stops; after a start (`started`), a dispose that came first leaves
   * that PTY to nobody, so it is killed. Overtaken by a restart, it finishes
   * the pane once the restart has settled.
   */
  const overtaken = async (started: boolean): Promise<boolean> => {
    if (!token.current) {
      if (started && life.disposed) void port.invoke('pty:kill', host.id);
      return true;
    }
    if (token.ptyCurrent) return false;
    await life.settled('restart', RESTART_WAIT_MS);
    if (token.current) finish({ isDirectSpawn: false, showShellPlaceholder: false });
    return true;
  };

  let reattached = false;
  let isDirectSpawn = false;
  let showShellPlaceholder = false;
  if (!life.ptyStarted) {
    host.bufferStartup();

    if (host.shellOnly) {
      // A service tab whose backing PTY is gone: the service died. Falling
      // back to a shell would hide the failure behind a plausible-looking
      // prompt, so say so and stop.
      if (host.mainOwned) {
        const targets = await port.invoke('pty:listForTask', ptyTaskId(host.id) ?? '', {
          kinds: ['service'],
        });
        if (await overtaken(false)) return;
        const exists = targets.success && targets.data && targets.data.includes(host.id);
        if (!exists) {
          host.write(
            clackBlock(
              'error',
              'Backing process not running for this tab.',
              'Press Run in the Ports panel to start it again.',
            ),
          );
          life.setStarted(token, true);
          return;
        }
      }

      let existingSnapshot: TerminalSnapshot | null = null;
      try {
        const snapshotResp = await port.invoke('pty:getSnapshot', host.id);
        if (snapshotResp.success && snapshotResp.data) {
          existingSnapshot = snapshotResp.data;
        }
      } catch (err) {
        // A legitimate "no snapshot" is a success with empty data, so reaching
        // the catch means IPC itself misbehaved.
        caught('terminal.snapshot', err, 'the snapshot was not read');
      }
      if (await overtaken(false)) return;

      const size = host.spawnSize();
      let shellResp = await port.invoke('pty:start', { id: host.id, cwd: host.cwd, ...size });
      if (await overtaken(true)) return;
      reattached = shellResp.success && shellResp.data.reattached;

      // Self-heal: an old bug could have spawned Claude into this shell-mode
      // PTY id, and `pty:start` reattaches blindly. Kill the stray and respawn a
      // real shell; its snapshot is the Claude session's, so drop it too.
      if (reattached && shellResp.success && shellResp.data.isDirectSpawn) {
        console.info(
          `[terminal] stray direct-spawn at shell id ${host.id} — killing and respawning as shell`,
        );
        void port.invoke('pty:kill', host.id);
        existingSnapshot = null;
        await new Promise((r) => setTimeout(r, 50));
        shellResp = await port.invoke('pty:start', { id: host.id, cwd: host.cwd, ...size });
        if (await overtaken(true)) return;
        reattached = shellResp.success && shellResp.data.reattached;
      }
      life.setStarted(token, true);

      // Reattach: restore from main's mirror (it has the output emitted while
      // no renderer was attached). Fresh spawn: replay the persisted snapshot,
      // unless it holds nothing but an idle prompt (the new shell prints its
      // own, whose first line is the cwd's basename).
      const promptLabel = basename(host.cwd);
      const snapshotData =
        existingSnapshot?.data && !isPromptOnlySnapshot(existingSnapshot.data, promptLabel)
          ? existingSnapshot.data
          : null;
      const restoreData =
        reattached && shellResp.success ? (shellResp.data.serializedState ?? null) : snapshotData;
      showShellPlaceholder = !reattached && !restoreData;
      if (restoreData) {
        try {
          host.write(restoreData);
          // Fresh spawn under replayed content: park the cursor at col 0 so
          // the shell's PROMPT_SP mark (%) overwrites itself.
          if (!reattached) host.write('\r\n');
        } catch (err) {
          caught('terminal.restore', err, 'the restored state was not written');
        }
      }
    } else {
      // main spawns a `claude attach` client, which repaints the whole screen.
      if (!life.reconnecting) host.setDetached(null);
      // Veil the pane until the new client paints: its first frames redraw the whole screen.
      host.activity('attach');
      const result = await host.startPty();
      if (await overtaken(true)) return;
      if (result.cancelled) cancelledStart(life, host);
      else life.setStarted(token, true);
      isDirectSpawn = result.isDirectSpawn;
      // A failed start wrote its message: lift the veil off it.
      if (!result.ok) host.activity('output');
    }
  }

  finish({ isDirectSpawn, showShellPlaceholder });
}

/**
 * Kills the PTY and starts it again, so the process picks up changed env and
 * settings (a foreign session only gets a fresh attach client). The old
 * listeners go first, so the exit fallback doesn't run. Single-flight; only a
 * dispose stops it, and a PTY started after the dispose is killed.
 */
export function runRestart(
  life: SessionLifecycle,
  port: PtyPort,
  host: SessionHost,
): Promise<void> {
  if (life.disposed) return Promise.resolve();
  return life.single('restart', () => restartOnce(life, port, host));
}

async function restartOnce(life: SessionLifecycle, port: PtyPort, host: SessionHost) {
  const token = life.begin('restart');
  life.awaitingReady = true;
  host.beginRestart();
  try {
    await restartPty(token, life, port, host);
  } catch (err) {
    // Nothing will say ready: the session is free for the next restart or attach.
    life.awaitingReady = false;
    throw err;
  } finally {
    // Buffered since the top, to absorb bytes in flight during the respawn;
    // left on, even after a throw, output would never reach xterm. The ready
    // fallback lifts the overlay if nothing says ready.
    if (token.current) {
      host.flushBuffered();
      host.armReadyFallback();
    }
  }
}

/** A restart's PTY half: the kill and the start. A dispose ends it at its next await. */
async function restartPty(
  token: OpToken,
  life: SessionLifecycle,
  port: PtyPort,
  host: SessionHost,
): Promise<void> {
  if (host.shellOnly) {
    // main drops the record at once, then waits for the child to exit, so
    // the respawn below spawns fresh.
    await port.invoke('pty:kill', host.id);
    if (!token.current) return;
    life.setStarted(token, false);
    await port.invoke('pty:start', { id: host.id, cwd: host.cwd, ...host.spawnSize() });
    if (!token.current) return void port.invoke('pty:kill', host.id);
    life.setStarted(token, true);
    host.connectPtyListeners();
  } else {
    // Refused, main has told the person why, and the start below shows the session it had again.
    await port.invoke(host.foreign ? 'pty:kill' : 'pty:restartSession', host.id);
    if (!token.current) return;
    life.setStarted(token, false);
    host.resetTerminal();
    host.setDetached(null);
    // Listen, buffered, before the start: a workspace-trust prompt it runs
    // must show live, or nobody can answer it and the start never settles.
    host.connectPtyListeners();
    const result = await host.startPty();
    if (!token.current) return void port.invoke('pty:kill', host.id);
    if (result.cancelled) cancelledStart(life, host);
    else life.setStarted(token, true);
  }
}

/**
 * Re-links to a PTY main just respawned under the same id (a service's Run
 * again). It does not kill the PTY, which main already started: drops the
 * stale listeners, wipes the dead run's output and attaches again.
 */
export async function runRespawn(
  life: SessionLifecycle,
  host: SessionHost,
  attach: (container: HTMLElement, opts: { autoFocus: boolean }) => Promise<void>,
): Promise<void> {
  if (life.disposed) return;
  const token = life.begin('respawn');
  host.dropPtyListeners();
  host.clearBuffer();
  life.setStarted(token, false);
  host.resetTerminal();
  const container = host.container;
  if (container) await attach(container, { autoFocus: true });
}

/** Re-attach after a detach (the Detached card's Re-attach). */
export async function runReattach(
  life: SessionLifecycle,
  host: SessionHost,
  attach: (container: HTMLElement, opts: { autoFocus: boolean }) => Promise<void>,
): Promise<void> {
  const container = host.container;
  if (life.disposed || !container || life.ptyStarted) return;
  life.begin('reattach');
  host.clearBuffer();
  await attach(container, { autoFocus: true });
}

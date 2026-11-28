/**
 * The async sequencing of a terminal session: attach, restart, respawn and
 * re-attach, as functions of its lifecycle, its PTY port and a host (the
 * session's xterm side). They hold every await, so the races between them are
 * here, and run in Node with fakes for the port and the host.
 */
import type { ElectronAPI } from '@renderer/platform';
import type { TerminalSnapshot } from '@shared/types';
import { clackBlock } from './clackLines';
import { isPromptOnlySnapshot } from './snapshotFilter';
import { RESTART_WAIT_MS, type OpToken, type SessionLifecycle } from './sessionLifecycle';

/**
 * Why an agent pane shows no session. Its attach client exited (`exitCode`;
 * `reconnecting`: Dash cycled the session and the pane is re-attaching on its
 * own, no Re-attach needed), or main cancelled its start (`reason:
 * 'cancelled'`: a kill superseded it, so nothing ran to exit).
 */
export type DetachedInfo =
  | { exitCode: number; reconnecting?: boolean; reason?: never }
  | { reason: 'cancelled'; exitCode?: never; reconnecting?: never };

/** The calls to main a session's runs make. */
export type PtyPort = Pick<
  ElectronAPI,
  | 'ptyStart'
  | 'ptyKill'
  | 'ptyKillAwait'
  | 'ptyRestartSession'
  | 'ptyGetSnapshot'
  | 'ptyListForTask'
>;

/** What the runs ask of the session's xterm side. */
export interface SessionHost {
  readonly id: string;
  readonly cwd: string;
  readonly shellOnly: boolean;
  /** The PTY is main's (a side-car TUI or a service run): never spawn one here. */
  readonly isTui: boolean;
  /** A session started outside Dash, attached by job id. */
  readonly foreign: boolean;

  /** Shown in `container`: the held output written, the recency marked. */
  show(container: HTMLElement): void;
  /** xterm opened in (or moved back into) `container`, and its GPU renderer attached. */
  mount(container: HTMLElement): Promise<void>;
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
  /** The size to spawn a PTY at. */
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
  /** Writes what was buffered and stops buffering. */
  flushBuffered(): void;
  armReadyFallback(): void;
  /** Stops buffering without writing. */
  clearBuffer(): void;
  /** The pane the session is shown in, if any. */
  readonly container: HTMLElement | null;
}

/** The task id inside a main-spawned tab's id: `tui:<featureId>:<taskId>`,
 *  `service:<taskId>:<slug>[:logs]` (legacy: `<feature>-tui:<taskId>`). */
function tabTaskId(id: string): string {
  const parts = id.split(':');
  return id.startsWith('tui:') ? (parts[2] ?? '') : (parts[1] ?? '');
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
  // A later pane op (a remount's attach), a detach or a dispose came during
  // the await: this attach is over.
  if (!token.current) return;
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
      if (started && life.disposed) port.ptyKill(host.id);
      return true;
    }
    if (token.ptyCurrent) return false;
    await life.settled('restart', RESTART_WAIT_MS);
    if (token.current) finish({ isDirectSpawn: false, showShellPlaceholder: false });
    return true;
  };

  let reattached = false;
  let isDirectSpawn = false;
  // A fresh shell spawn with nothing to restore gets the dim `folder $` ghost.
  let showShellPlaceholder = false;
  if (!life.ptyStarted) {
    host.bufferStartup();

    if (host.shellOnly) {
      // A TUI or service tab whose backing PTY is gone: the orchestrator or
      // side-car died. Falling back to a shell would hide the failure behind
      // a plausible-looking prompt, so say so and stop.
      if (host.isTui) {
        const targets = await port.ptyListForTask(tabTaskId(host.id), {
          kinds: ['tui', 'service'],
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
        const snapshotResp = await port.ptyGetSnapshot(host.id);
        if (snapshotResp.success && snapshotResp.data) {
          existingSnapshot = snapshotResp.data;
        }
      } catch (err) {
        // A legitimate "no snapshot" is a success with empty data, so reaching
        // the catch means IPC itself misbehaved.
        console.warn('[terminal] ptyGetSnapshot failed:', err);
      }
      if (await overtaken(false)) return;

      const size = host.spawnSize();
      let shellResp = await port.ptyStart({ id: host.id, cwd: host.cwd, ...size });
      if (await overtaken(true)) return;
      reattached = shellResp.data?.reattached ?? false;

      // Self-heal: an old bug could have spawned Claude into this shell-mode
      // PTY id, and ptyStart reattaches blindly. Kill the stray and respawn a
      // real shell; its snapshot is the Claude session's, so drop it too.
      if (reattached && shellResp.data?.isDirectSpawn) {
        console.warn(
          `[terminal] stray direct-spawn at shell id ${host.id} — killing and respawning as shell`,
        );
        port.ptyKill(host.id);
        existingSnapshot = null;
        await new Promise((r) => setTimeout(r, 50));
        shellResp = await port.ptyStart({ id: host.id, cwd: host.cwd, ...size });
        if (await overtaken(true)) return;
        reattached = shellResp.data?.reattached ?? false;
      }
      life.setStarted(token, true);

      // Reattach: restore from main's mirror (it has the output emitted while
      // no renderer was attached). Fresh spawn: replay the persisted snapshot,
      // unless it holds nothing but an idle prompt (the new shell prints its
      // own, whose first line is the cwd's basename).
      const promptLabel = host.cwd.split('/').filter(Boolean).pop() ?? host.cwd;
      const snapshotData =
        existingSnapshot?.data && !isPromptOnlySnapshot(existingSnapshot.data, promptLabel)
          ? existingSnapshot.data
          : null;
      const restoreData = reattached ? (shellResp.data?.serializedState ?? null) : snapshotData;
      showShellPlaceholder = !reattached && !restoreData;
      if (restoreData) {
        try {
          host.write(restoreData);
          // Fresh spawn under replayed content: park the cursor at col 0 so
          // the shell's PROMPT_SP mark (%) overwrites itself.
          if (!reattached) host.write('\r\n');
        } catch (err) {
          console.warn('[terminal] writing restored state to xterm failed:', err);
        }
      }
    } else {
      // Claude Code: main finds (or dispatches) the task's session and spawns
      // a `claude attach` client, which repaints the whole screen.
      if (!life.reconnecting) host.setDetached(null);
      // Veil the pane until the new client paints (K4).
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
 * Kills the PTY and starts it again, so the process picks up what changed
 * since it was spawned (env vars, settings). A shell is killed and respawned;
 * an agent pane is re-dispatched (a foreign session only gets a fresh attach
 * client). The old listeners go first, so the exit fallback doesn't run.
 *
 * Single-flight: a restart asked for while one runs joins it. Only a dispose
 * stops it; a PTY its start brought up after the dispose is killed.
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
    await port.ptyKillAwait(host.id);
    if (!token.current) return;
    life.setStarted(token, false);
    await port.ptyStart({ id: host.id, cwd: host.cwd, ...host.spawnSize() });
    if (!token.current) return port.ptyKill(host.id);
    life.setStarted(token, true);
    host.connectPtyListeners();
  } else {
    if (!host.foreign) {
      await port.ptyRestartSession(host.id);
    } else {
      await port.ptyKillAwait(host.id);
    }
    if (!token.current) return;
    life.setStarted(token, false);
    host.resetTerminal();
    host.setDetached(null);
    // Listen, buffered, before the start: a workspace-trust prompt it runs
    // must show live, or nobody can answer it and the start never settles.
    host.connectPtyListeners();
    const result = await host.startPty();
    if (!token.current) return port.ptyKill(host.id);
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

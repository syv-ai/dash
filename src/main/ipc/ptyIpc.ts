import { ptyContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { IpcError } from './validate';
import {
  startPty,
  ptyRegistry,
  taskSessionService,
  UntrustedWorkspaceError,
  terminalSnapshotService,
  remoteControlService,
} from '@main/services/session';
import { telemetryService } from '@main/services/telemetry';

export function registerPtyIpc(): void {
  implement(ptyContract, {
    'pty:startDirect': async (event, args) => {
      try {
        // Main reads the task's cwd, model, mode and job from the DB
        // (startTaskSession), not the renderer's. A missing or too-old CLI is
        // refused there (UNSUPPORTED_CLI): defense in depth, so a stale renderer
        // never falls back to a shell in the task pane.
        const result = await taskSessionService.attach({
          id: args.id,
          cols: args.cols,
          rows: args.rows,
          isDark: args.isDark,
          sender: event.sender,
        });
        telemetryService.capture('terminal_started');
        return result;
      } catch (error) {
        if (!(error instanceof UntrustedWorkspaceError)) throw error;
        // The pane runs the same trust prompt for both, in `root`; an
        // added folder is named, since it isn't the task's own.
        throw error.kind === 'addDir'
          ? new IpcError(error.message, 'UNTRUSTED_ADD_DIR', { data: { folder: error.root } })
          : new IpcError(error.message, 'UNTRUSTED_WORKSPACE');
      }
    },
    'pty:trustWorkspace': async (event, args) => ({
      trusted: await taskSessionService.runTrustPrompt({ ...args, sender: event.sender }),
    }),
    'pty:start': (event, args) => startPty({ ...args, sender: event.sender }),
    'pty:input': (_event, { id, data }) => ptyRegistry.paneInput(id, data),
    'pty:resize': (_event, { id, cols, rows }) => ptyRegistry.resize(id, cols, rows),
    // Resolves only after the child has exited (or the grace window elapsed).
    // The renderer awaits this before respawning so a fresh `claude --resume`
    // never races the dying process for the session jsonl. The record is torn
    // down synchronously on arrival, so a later `pty:input` for the id is a no-op.
    'pty:kill': (_event, id) => ptyRegistry.kill(id),
    // `claude stop` the supervisor job: killing the agent PTY alone only detaches
    // the client, and the session keeps running.
    'pty:stopSession': (_event, taskId, reason) => taskSessionService.stop(taskId, reason),
    // The renderer's restart path awaits this before re-attaching.
    'pty:restartSession': (_event, taskId) => taskSessionService.restart(taskId),
    'pty:listForTask': (_event, taskId, opts) => ptyRegistry.listForTask(taskId, opts),
    'pty:enableRemoteControl': (_event, ptyId) => taskSessionService.enableRemoteControl(ptyId),
    'pty:disableRemoteControl': (_event, { taskId }) =>
      taskSessionService.disableRemoteControl(taskId),
    'pty:getRemoteControlStates': () => remoteControlService.getAllStates(),
    // Shell and service tabs; agent panes repaint on attach.
    'pty:getSnapshot': (_event, id) => terminalSnapshotService.getSnapshot(id),
    'pty:clearSnapshot': (_event, id) => terminalSnapshotService.deleteSnapshot(id),
  });
}

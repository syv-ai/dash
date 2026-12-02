import type {
  IpcFailure,
  IpcResponse,
  PermissionMode,
  RemoteControlState,
  RendererSleepReason,
  TerminalSnapshot,
} from '../../types';
import type { Direct } from '../contract';

/** Terminal lifecycle, remote control and terminal snapshots. */
export interface PtyInvoke {
  'pty:startDirect': Direct<
    'ptyStartDirect',
    [
      args: {
        id: string;
        cwd: string;
        cols: number;
        rows: number;
        permissionMode?: PermissionMode;
        isDark?: boolean;
      },
    ],
    IpcResponse<
      {
        reattached: boolean;
        isDirectSpawn: boolean;
        /** Supervisor job the pane is attached to. */ jobId: string;
      },
      IpcFailure<'UNTRUSTED_ADD_DIR', { folder: string }>
    >
  >;
  /** After ptyStartDirect failed with UNTRUSTED_WORKSPACE: run Claude Code's
   *  trust prompt in the pane. `trusted` once accepted; false if it exited. */
  'pty:trustWorkspace': Direct<
    'ptyTrustWorkspace',
    [args: { id: string; cols: number; rows: number; isDark?: boolean }],
    IpcResponse<{ trusted: boolean }>
  >;
  'pty:start': Direct<
    'ptyStart',
    [args: { id: string; cwd: string; cols: number; rows: number }],
    IpcResponse<{ reattached: boolean; isDirectSpawn: boolean; serializedState?: string }>
  >;
  /** Answers once the PTY has exited (or its grace window elapsed); a caller
   *  that doesn't respawn into the id need not wait. */
  'pty:kill': Direct<'ptyKill', [id: string], IpcResponse<void>>;
  /** Put the task to sleep: `claude stop` its supervisor job and kill the
   *  attach client. The next ptyStartDirect resumes the same session.
   *  `reason` is for telemetry (`session_slept.reason`). */
  'pty:stopSession': Direct<
    'ptyStopSession',
    [taskId: string, reason: RendererSleepReason],
    IpcResponse<void>
  >;
  /** Stop + forget the task's supervisor job; the next ptyStartDirect resumes
   *  the same session in a fresh job (picks up env/ports changes). */
  'pty:restartSession': Direct<'ptyRestartSession', [taskId: string], IpcResponse<void>>;
  'pty:listForTask': Direct<
    'ptyListForTask',
    [
      taskId: string,
      opts?: { kinds?: ('agent' | 'shell' | 'tui' | 'service')[]; featureId?: string },
    ],
    IpcResponse<string[]>
  >;
  'pty:remoteControl:enable': Direct<'ptyRemoteControlEnable', [ptyId: string], IpcResponse<void>>;
  'pty:remoteControl:getAllStates': Direct<
    'ptyRemoteControlGetAllStates',
    [],
    IpcResponse<Record<string, RemoteControlState>>
  >;
  'pty:snapshot:get': Direct<'ptyGetSnapshot', [id: string], IpcResponse<TerminalSnapshot | null>>;
  'pty:snapshot:clear': Direct<'ptyClearSnapshot', [id: string], IpcResponse<void>>;
}

import type {
  IpcFailure,
  IpcResponse,
  RemoteControlState,
  RendererSleepReason,
  TerminalSnapshot,
} from '../../types';
import type { Invoke } from '../contract';

/** Terminal lifecycle, remote control and terminal snapshots. */
export interface PtyInvoke {
  'pty:startDirect': Invoke<
    'ptyStartDirect',
    [
      args: {
        id: string;
        cols: number;
        rows: number;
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
  'pty:trustWorkspace': Invoke<
    'ptyTrustWorkspace',
    [args: { id: string; cols: number; rows: number; isDark?: boolean }],
    IpcResponse<{ trusted: boolean }>
  >;
  'pty:start': Invoke<
    'ptyStart',
    [args: { id: string; cwd: string; cols: number; rows: number }],
    IpcResponse<{ reattached: boolean; isDirectSpawn: boolean; serializedState?: string }>
  >;
  /** Answers once the PTY has exited (or its grace window elapsed); a caller
   *  that doesn't respawn into the id need not wait. */
  'pty:kill': Invoke<'ptyKill', [id: string], IpcResponse<void>>;
  /** Put the task to sleep: `claude stop` its supervisor job and kill the
   *  attach client. The next ptyStartDirect resumes the same session.
   *  `reason` is for telemetry (`session_slept.reason`). */
  'pty:stopSession': Invoke<
    'ptyStopSession',
    [taskId: string, reason: RendererSleepReason],
    IpcResponse<void>
  >;
  /** Stop + forget the task's supervisor job; the next ptyStartDirect resumes
   *  the same session in a fresh job (picks up env/ports changes). */
  'pty:restartSession': Invoke<'ptyRestartSession', [taskId: string], IpcResponse<void>>;
  'pty:listForTask': Invoke<
    'ptyListForTask',
    [
      taskId: string,
      opts?: { kinds?: ('agent' | 'shell' | 'tui' | 'service')[]; featureId?: string },
    ],
    IpcResponse<string[]>
  >;
  'pty:remoteControl:enable': Invoke<'ptyRemoteControlEnable', [ptyId: string], IpcResponse<void>>;
  'pty:remoteControl:getAllStates': Invoke<
    'ptyRemoteControlGetAllStates',
    [],
    IpcResponse<Record<string, RemoteControlState>>
  >;
  'pty:snapshot:get': Invoke<'ptyGetSnapshot', [id: string], IpcResponse<TerminalSnapshot | null>>;
  'pty:snapshot:clear': Invoke<'ptyClearSnapshot', [id: string], IpcResponse<void>>;
}

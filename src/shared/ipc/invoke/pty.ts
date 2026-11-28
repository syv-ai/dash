import type {
  ActivityInfo,
  IpcResponse,
  PermissionMode,
  RemoteControlState,
  RendererSleepReason,
  StatusLineData,
  TerminalSnapshot,
  UntrustedAddDirFailure,
  UsageLimitHit,
} from '../../types';
import type { Direct } from '../contract';

/** Terminal lifecycle and what is observed per PTY: activity, remote control, the status line and snapshots. */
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
    | IpcResponse<{
        reattached: boolean;
        isDirectSpawn: boolean;
        /** Supervisor job the pane is attached to. */ jobId: string;
      }>
    | UntrustedAddDirFailure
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
  'pty:kill-await': Direct<'ptyKillAwait', [id: string], IpcResponse<void>>;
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
  'pty:startCommand': Direct<
    'ptyStartCommand',
    [
      opts: {
        id: string;
        command: string;
        args: string[];
        cwd: string;
        cols: number;
        rows: number;
        env?: Record<string, string>;
        taskId: string;
        featureId: string;
      },
    ],
    IpcResponse<{ reattached: boolean }>
  >;
  'pty:activity:getAll': Direct<'ptyGetAllActivity', [], IpcResponse<Record<string, ActivityInfo>>>;
  'pty:remoteControl:enable': Direct<'ptyRemoteControlEnable', [ptyId: string], IpcResponse<void>>;
  'pty:remoteControl:getAllStates': Direct<
    'ptyRemoteControlGetAllStates',
    [],
    IpcResponse<Record<string, RemoteControlState>>
  >;
  'pty:statusLine:getAll': Direct<
    'ptyGetAllStatusLine',
    [],
    IpcResponse<Record<string, StatusLineData>>
  >;
  /** The account's usage limit hit, or null; pushed on every change. */
  'pty:usageLimit:get': Direct<'ptyGetUsageLimit', [], IpcResponse<UsageLimitHit | null>>;
  'pty:snapshot:get': Direct<'ptyGetSnapshot', [id: string], IpcResponse<TerminalSnapshot | null>>;
  'pty:snapshot:clear': Direct<'ptyClearSnapshot', [id: string], IpcResponse<void>>;
  'pty:writeTaskContext': Direct<
    'ptyWriteTaskContext',
    [args: { taskId: string; prompt: string }],
    IpcResponse<void>
  >;
  'pty:setInitialPrompt': Direct<
    'ptySetInitialPrompt',
    [args: { taskId: string; prompt: string }],
    IpcResponse<void>
  >;
}

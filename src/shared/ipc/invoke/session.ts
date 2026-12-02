import type { IpcResponse, SupervisorSession, Task } from '../../types';
import type { Invoke } from '../contract';

/** Sessions under Claude Code's supervisor (`claude agents --json`), including ones started outside Dash. Task-owned sessions are driven through pty. */
export interface SessionInvoke {
  /** Last listing main holds; `refresh` re-reads the supervisor first. */
  'session:list': Invoke<
    'sessionList',
    [args?: { refresh?: boolean }],
    IpcResponse<SupervisorSession[]>
  >;
  /** Open a `claude attach` PTY for a session that belongs to no task; the PTY
   *  id is `session:<jobId>`. */
  'session:attach': Invoke<
    'sessionAttach',
    [args: { jobId: string; cwd: string; cols: number; rows: number; isDark?: boolean }],
    IpcResponse<{ id: string }>
  >;
  'session:stop': Invoke<'sessionStop', [jobId: string], IpcResponse<void>>;
  'session:remove': Invoke<'sessionRemove', [jobId: string], IpcResponse<void>>;
  /** Create a task at the session's cwd that owns the session from now on. */
  'session:adopt': Invoke<
    'sessionAdopt',
    [args: { projectId: string; jobId: string }],
    IpcResponse<Task>
  >;
}

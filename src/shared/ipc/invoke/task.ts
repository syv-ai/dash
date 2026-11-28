import type {
  BypassAvailability,
  CreateTaskInput,
  CreateTaskResult,
  DeleteTaskOptions,
  IpcResponse,
  SetTaskDashAccessInput,
  SetTaskFavoriteInput,
  SetTaskLaunchOptionsInput,
  SetTaskProtectedInput,
  Task,
  TaskMessageAddresses,
} from '../../types';
import type { Direct } from '../contract';

/** Task lifecycle through main's TaskService, and a task's flags and launch options. */
export interface TaskInvoke {
  /** Create a task through main's TaskService (worktree, row, ports, first prompt). */
  'task:create': Direct<'createTask', [input: CreateTaskInput], IpcResponse<CreateTaskResult>>;
  'task:delete': Direct<'deleteTask', [id: string, options?: DeleteTaskOptions], IpcResponse<void>>;
  'task:archive': Direct<'archiveTask', [id: string], IpcResponse<void>>;
  'task:restore': Direct<'restoreTask', [id: string], IpcResponse<void>>;
  /** Turn a task's Dash access on or off; returns the updated task. Applies at its next dispatch. */
  'task:setDashAccess': Direct<
    'setTaskDashAccess',
    [input: SetTaskDashAccessInput],
    IpcResponse<Task>
  >;
  'task:setFavorite': Direct<'setTaskFavorite', [input: SetTaskFavoriteInput], IpcResponse<Task>>;
  /** Keep agents (dashctl) from archiving or deleting the task, or let them again. */
  'task:setProtected': Direct<
    'setTaskProtected',
    [input: SetTaskProtectedInput],
    IpcResponse<Task>
  >;
  /** Change how the task's session launches (extra arguments, …); restart applies it. */
  'task:setLaunchOptions': Direct<
    'setTaskLaunchOptions',
    [input: SetTaskLaunchOptionsInput],
    IpcResponse<Task>
  >;
  /** Whether Claude Code's settings let a session in `cwd` (a task's checkout, or a
   *  project's folder) skip permissions (claudeBypassPolicy). */
  'claude:bypassAvailability': Direct<
    'getBypassAvailability',
    [cwd: string],
    IpcResponse<BypassAvailability>
  >;
  /** Where SendMessage reaches the task's live session; null when it is not running. */
  'task:messageAddresses': Direct<
    'getTaskMessageAddresses',
    [id: string],
    IpcResponse<TaskMessageAddresses | null>
  >;
  /** When the task's conversation last changed (epoch ms), or null before it has one. */
  'task:lastActive': Direct<'getTaskLastActive', [id: string], IpcResponse<number | null>>;
}

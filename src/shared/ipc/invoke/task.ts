import type {
  BypassAvailability,
  CreateTaskInput,
  CreateTaskResult,
  DeleteTaskOptions,
  IpcResponse,
  Task,
  TaskMessageAddresses,
  UpdateTaskInput,
} from '../../types';
import type { Direct } from '../contract';

/** Task lifecycle through main's TaskService, and a task's flags and launch options. */
export interface TaskInvoke {
  /** Create a task through main's TaskService (worktree, row, ports, first prompt). */
  'task:create': Direct<'createTask', [input: CreateTaskInput], IpcResponse<CreateTaskResult>>;
  'task:delete': Direct<'deleteTask', [id: string, options?: DeleteTaskOptions], IpcResponse<void>>;
  'task:archive': Direct<'archiveTask', [id: string], IpcResponse<void>>;
  'task:restore': Direct<'restoreTask', [id: string], IpcResponse<void>>;
  /** Change a task's flags and launch options; returns the updated task. A running
   *  session picks up Dash access and launch options when it restarts. */
  'task:update': Direct<'updateTask', [input: UpdateTaskInput], IpcResponse<Task>>;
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

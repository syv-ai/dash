import type { DeleteTaskOptions, IpcResponse, Project, StoredTask } from '../../types';
import type { Invoke } from '../contract';

/** SQLite-backed records: projects and tasks. */
export interface DbInvoke {
  'db:getProjects': Invoke<'getProjects', [], IpcResponse<Project[]>>;
  'db:saveProject': Invoke<
    'saveProject',
    [project: Partial<Project> & { name: string; path: string }],
    IpcResponse<Project>
  >;
  /** Deletes every task as `deleteTask` does (options apply to each), then the project. */
  'db:deleteProject': Invoke<
    'deleteProject',
    [id: string, options: DeleteTaskOptions],
    IpcResponse<void>
  >;
  'db:archiveProject': Invoke<'archiveProject', [id: string], IpcResponse<void>>;
  'db:restoreProject': Invoke<'restoreProject', [id: string], IpcResponse<void>>;
  'db:getTasks': Invoke<'getTasks', [projectId: string], IpcResponse<StoredTask[]>>;
  'db:reorderTasks': Invoke<
    'reorderTasks',
    [projectId: string, orderedTaskIds: string[]],
    IpcResponse<void>
  >;
}

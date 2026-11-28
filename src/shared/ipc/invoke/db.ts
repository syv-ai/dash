import type { Conversation, DeleteTaskOptions, IpcResponse, Project, Task } from '../../types';
import type { Direct } from '../contract';

/** SQLite-backed records: projects, tasks and conversations. */
export interface DbInvoke {
  'db:getProjects': Direct<'getProjects', [], IpcResponse<Project[]>>;
  'db:saveProject': Direct<
    'saveProject',
    [project: Partial<Project> & { name: string; path: string }],
    IpcResponse<Project>
  >;
  /** Deletes every task as `deleteTask` does (options apply to each), then the project. */
  'db:deleteProject': Direct<
    'deleteProject',
    [id: string, options: DeleteTaskOptions],
    IpcResponse<void>
  >;
  'db:archiveProject': Direct<'archiveProject', [id: string], IpcResponse<void>>;
  'db:restoreProject': Direct<'restoreProject', [id: string], IpcResponse<void>>;
  'db:getTasks': Direct<'getTasks', [projectId: string], IpcResponse<Task[]>>;
  'db:saveTask': Direct<
    'saveTask',
    [task: Partial<Task> & { projectId: string; name: string; branch: string; path: string }],
    IpcResponse<Task>
  >;
  'db:reorderTasks': {
    method: 'reorderTasks';
    params: [projectId: string, orderedTaskIds: string[]];
    wire: [args: { projectId: string; orderedTaskIds: string[] }];
    result: IpcResponse<void>;
  };
  'db:getConversations': Direct<'getConversations', [taskId: string], IpcResponse<Conversation[]>>;
  'db:getOrCreateDefaultConversation': Direct<
    'getOrCreateDefaultConversation',
    [taskId: string],
    IpcResponse<Conversation>
  >;
}

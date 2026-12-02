import type { DeleteTaskOptions, Project } from '../../types';
import type { IpcResponse } from '../../ipcResponse';
import type { PathFacts } from '../../pathFacts';
import type { Invoke } from '../contract';

/** Projects: their records, and creating a project's source tree (clone, empty or agent-scaffold). */
export interface ProjectInvoke {
  'project:list': Invoke<'getProjects', [], IpcResponse<Project[]>>;
  'project:save': Invoke<
    'saveProject',
    [project: Partial<Project> & { name: string; path: string }],
    IpcResponse<Project>
  >;
  /** Deletes every task as `deleteTask` does (options apply to each), then the project. */
  'project:delete': Invoke<
    'deleteProject',
    [id: string, options: DeleteTaskOptions],
    IpcResponse<void>
  >;
  'project:archive': Invoke<'archiveProject', [id: string], IpcResponse<void>>;
  'project:restore': Invoke<'restoreProject', [id: string], IpcResponse<void>>;
  /** What a typed path is on disk (`~` expanded), and the project it belongs to, if any. */
  'project:inspectPath': Invoke<'projectInspectPath', [input: string], IpcResponse<PathFacts>>;
  /** `parentDir` may start with `~`. */
  'project:clone': Invoke<
    'projectClone',
    [args: { url: string; parentDir: string }],
    IpcResponse<{ path: string; name: string }>
  >;
  'project:createEmpty': Invoke<
    'projectCreateEmpty',
    [args: { parentDir: string; name: string; initGit: boolean }],
    IpcResponse<{ path: string; name: string }>
  >;
}

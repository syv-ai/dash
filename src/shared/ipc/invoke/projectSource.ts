import type { IpcResponse } from '../../types';
import type { PathFacts } from '../../pathFacts';
import type { Direct } from '../contract';

/** Creating a project's source tree: clone, empty or agent-scaffold. */
export interface ProjectSourceInvoke {
  /** What a typed path is on disk (`~` expanded), and the project it belongs to, if any. */
  'project:inspectPath': Direct<'projectInspectPath', [input: string], IpcResponse<PathFacts>>;
  /** `parentDir` may start with `~`. */
  'project:clone': Direct<
    'projectClone',
    [args: { url: string; parentDir: string }],
    IpcResponse<{ path: string; name: string }>
  >;
  'project:createEmpty': Direct<
    'projectCreateEmpty',
    [args: { parentDir: string; name: string; initGit: boolean }],
    IpcResponse<{ path: string; name: string }>
  >;
  'project:listDir': Direct<'projectListDir', [dir: string], IpcResponse<string[]>>;
}

import type { IpcResponse } from '../../types';
import type { PathFacts } from '../../pathFacts';
import type { Invoke } from '../contract';

/** Creating a project's source tree: clone, empty or agent-scaffold. */
export interface ProjectSourceInvoke {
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

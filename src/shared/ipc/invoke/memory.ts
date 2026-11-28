import type { IpcResponse, ProjectMemory } from '../../types';
import type { Direct } from '../contract';

/** Claude Code auto-memory for a project; a memory's text is edited in the editor. */
export interface MemoryInvoke {
  'memory:get': Direct<'memoryGet', [args: { projectPath: string }], IpcResponse<ProjectMemory>>;
  'memory:openDir': Direct<'memoryOpenDir', [args: { projectPath: string }], IpcResponse<null>>;
  /** Move a memory (a file name in the folder) to the trash and drop its index lines. */
  'memory:delete': Direct<
    'memoryDelete',
    [args: { projectPath: string; file: string }],
    IpcResponse<null>
  >;
  /** Each project's count of memories written since its memory was last seen, by project id. */
  'memory:newCounts': Direct<'memoryNewCounts', [], IpcResponse<Record<string, number>>>;
  /** The project's memory was looked at: its memories stop counting as new. */
  'memory:markSeen': Direct<'memoryMarkSeen', [args: { projectId: string }], IpcResponse<null>>;
}

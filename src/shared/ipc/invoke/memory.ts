import type { IpcResponse } from '../../ipcResponse';
import type { ProjectMemory } from '../../memory';
import type { Invoke } from '../contract';

/** Claude Code auto-memory for a project; a memory's text is edited in the editor. */
export interface MemoryInvoke {
  'memory:get': Invoke<'memoryGet', [args: { projectPath: string }], IpcResponse<ProjectMemory>>;
  'memory:openDir': Invoke<'memoryOpenDir', [args: { projectPath: string }], IpcResponse>;
  /** Move a memory (a file name in the folder) to the trash and drop its index lines. */
  'memory:delete': Invoke<
    'memoryDelete',
    [args: { projectPath: string; file: string }],
    IpcResponse
  >;
  /** Each project's count of memories written since its memory was last seen, by project id. */
  'memory:newCounts': Invoke<'memoryNewCounts', [], IpcResponse<Record<string, number>>>;
  /** The project's memory was looked at: its memories stop counting as new. */
  'memory:markSeen': Invoke<'memoryMarkSeen', [args: { projectId: string }], IpcResponse>;
}

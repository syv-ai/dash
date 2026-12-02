import type { IpcResponse } from '../../ipcResponse';
import type { TaskScratchpad } from '../../agent';
import type { Invoke } from '../contract';

/** The task sidebar's Agent tab: the task session's scratchpad. Each call names a task; main resolves its folder. */
export interface AgentInvoke {
  /** The task's scratchpad and its files; null when it has had no session. */
  'agent:scratchpad': Invoke<
    'agentScratchpad',
    [args: { taskId: string }],
    IpcResponse<TaskScratchpad | null>
  >;
}

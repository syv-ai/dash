import type { IpcResponse } from '../../types';
import type { TaskScratchpad } from '../../agent';
import type { Direct } from '../contract';

/** The task sidebar's Agent tab: the task session's scratchpad. Each call names a task; main resolves its folder. */
export interface AgentInvoke {
  /** The task's scratchpad and its files; null when it has had no session. */
  'agent:scratchpad': Direct<
    'agentScratchpad',
    [args: { taskId: string }],
    IpcResponse<TaskScratchpad | null>
  >;
}

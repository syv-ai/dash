import { z } from 'zod';
import type { TaskScratchpad } from '../../agent';
import { invoke, returns, type DomainContract } from './define';

export const agentContract = {
  /** The task's scratchpad and its files; null when it has had no session. Main resolves the task's folder. */
  'agent:scratchpad': invoke(
    [z.object({ taskId: z.string().min(1) })],
    returns<TaskScratchpad | null>(),
  ),
} satisfies DomainContract<'agent'>;

import { z } from 'zod';
import type { TaskScratchpad } from '../../agent';
import type { FileContentSearch } from '../../search';
import { invoke, returns, type DomainContract } from './define';
import { searchQuery } from './schemas';

export const agentContract = {
  /** The task's scratchpad and its files; null when it has had no session. Main resolves the task's folder. */
  'agent:scratchpad': invoke(
    [z.object({ taskId: z.string().min(1) })],
    returns<TaskScratchpad | null>(),
  ),
  /** The lines of the task's scratchpad files holding `query`; none with no scratchpad yet. */
  'agent:searchScratchpad': invoke(
    [z.object({ taskId: z.string().min(1), query: searchQuery })],
    returns<FileContentSearch>(),
  ),
} satisfies DomainContract<'agent'>;

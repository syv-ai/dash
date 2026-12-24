import { z } from 'zod';
import type { ProjectMemory } from '../../memory';
import { isAbsolutePath } from '../../paths';
import { invoke, returns, type DomainContract } from './define';

const projectPathShape = {
  projectPath: z.string().refine(isAbsolutePath, 'must be an absolute path'),
};

/** Claude Code's auto-memory for a project; a memory's text is edited in the editor. */
export const memoryContract = {
  'memory:get': invoke([z.object(projectPathShape)], returns<ProjectMemory>()),
  /** Reveal the folder in the OS file manager; main works the folder out itself, so this only ever opens a memory folder. */
  'memory:openDir': invoke([z.object(projectPathShape)]),
  /** Move a memory (a file name in the folder) to the OS trash, so it can be put back, and drop its index lines. */
  'memory:delete': invoke([z.object({ ...projectPathShape, file: z.string().min(1) })]),
  /** Each project's count of memories written since its memory was last seen, by project id. */
  'memory:newCounts': invoke([], returns<Record<string, number>>()),
  /** The project's memory was looked at: its memories stop counting as new. Answers when it was last seen before. */
  'memory:markSeen': invoke(
    [z.object({ projectId: z.string() })],
    returns<{ seenBefore: number | null }>(),
  ),
} satisfies DomainContract<'memory'>;

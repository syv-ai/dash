import { z } from 'zod';
import type { PathFacts } from '../../pathFacts';
import type { Project } from '../../types';
import { invoke, returns, type DomainContract } from './define';
import { deleteTaskOptionsSchema, projectInputSchema } from './schemas';

/** Where a new project's folder is made; `parentDir` may start with `~`. */
const madeFolder = returns<{ path: string; name: string }>();

/** Projects: their records, and creating a project's source tree (clone, empty or agent-scaffold). */
export const projectContract = {
  'project:list': invoke([], returns<Project[]>()),
  'project:save': invoke([projectInputSchema], returns<Project>()),
  /** Deletes every task as `task:delete` does (options apply to each), then the project. */
  'project:delete': invoke([z.string(), deleteTaskOptionsSchema]),
  'project:archive': invoke([z.string()]),
  'project:restore': invoke([z.string()]),
  /** What a typed path is on disk (`~` expanded), and the project it belongs to, if any. */
  'project:inspectPath': invoke([z.string().min(1).max(4096)], returns<PathFacts>()),
  'project:clone': invoke([z.object({ url: z.string(), parentDir: z.string() })], madeFolder),
  'project:createEmpty': invoke(
    [z.object({ parentDir: z.string(), name: z.string(), initGit: z.boolean() })],
    madeFolder,
  ),
} satisfies DomainContract<'project'>;

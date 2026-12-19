import { z } from 'zod';
import type { Task } from '../../types';
import { invoke, returns, type DomainContract } from './define';

/** Sessions under Claude Code's supervisor (`claude agents --json`; the listing is the `session:list` event), including ones started outside Dash. Task-owned sessions are driven through pty. */
export const sessionContract = {
  /** Open a `claude attach` PTY for a session that belongs to no task; the PTY id is `session:<jobId>`. */
  'session:attach': invoke(
    [
      z.object({
        jobId: z.string(),
        cwd: z.string(),
        cols: z.number(),
        rows: z.number(),
        isDark: z.boolean().optional(),
      }),
    ],
    returns<{ id: string }>(),
  ),
  'session:stop': invoke([z.string()]),
  'session:remove': invoke([z.string()]),
  /** Create a task at the session's cwd that owns the session from now on. */
  'session:adopt': invoke(
    [z.object({ projectId: z.string(), jobId: z.string() })],
    returns<Task>(),
  ),
} satisfies DomainContract<'session'>;

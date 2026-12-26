import { z } from 'zod';
import type { Task } from '../../types';
import { invoke, returns, type DomainContract } from './define';

/** A session as the listing names it (`JobRef`). */
const jobRef = z.object({ home: z.string().nullable(), jobId: z.string() });

/** Sessions under Claude Code's supervisor (`claude agents --json`; the listing is the `session:list` event), including ones started outside Dash. Task-owned sessions are driven through pty. */
export const sessionContract = {
  /** Open a `claude attach` PTY for a session that belongs to no task; the PTY id is `sessionPtyId`'s. */
  'session:attach': invoke(
    [
      jobRef.extend({
        cwd: z.string(),
        cols: z.number(),
        rows: z.number(),
        isDark: z.boolean().optional(),
      }),
    ],
    returns<{ id: string }>(),
  ),
  'session:stop': invoke([jobRef]),
  'session:remove': invoke([jobRef]),
  /** Create a task at the session's cwd that owns the session from now on. */
  'session:adopt': invoke([jobRef.extend({ projectId: z.string() })], returns<Task>()),
} satisfies DomainContract<'session'>;

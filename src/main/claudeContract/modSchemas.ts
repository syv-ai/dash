import { z } from 'zod';
import type { LivePost } from '@shared/live';

/** What Dash's mod posts from a session (`claude-mod/hooks/register.mjs`); a subagent's fields are Claude Code's own. */

const NAME_LIMIT = 300;
const shortText = z.string().transform((text) => text.slice(0, NAME_LIMIT));

export const livePostSchema = z.object({
  recorded: z.number(),
  blocks: z.array(
    z.object({
      id: z.number().int().positive(),
      kind: z.enum(['text', 'thinking', 'tool']),
      name: shortText.nullable(),
      callId: z.string().nullable(),
      row: z.string().nullable(),
      from: z.number().int().nonnegative(),
      text: z.string(),
    }),
  ),
  agents: z.array(
    z.object({
      id: z.string(),
      name: shortText.nullable(),
      type: shortText,
      description: shortText,
      // One Claude Code adds is some way of not having ended.
      status: z.enum(['pending', 'running', 'waiting', 'idle']).catch('running'),
      startedAt: z.number(),
      tokens: z.number().nonnegative(),
    }),
  ),
}) satisfies z.ZodType<LivePost>;

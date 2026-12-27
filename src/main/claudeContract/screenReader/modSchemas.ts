import { z } from 'zod';
import type { LivePost } from '@shared/conversation/live';
import { watchedArtifact } from './readers/scripts';

/** What Dash's mod posts from a session (`claude-mod/hooks/register.mjs`); a subagent's fields are Claude Code's own. */

const NAME_LIMIT = 300;
const COMMAND_LIMIT = 2000;
const shortText = z.string().transform((text) => text.slice(0, NAME_LIMIT));

export const livePostSchema = z.object({
  recorded: z.number(),
  commands: z
    .array(
      z
        .object({
          name: z.string().min(1).max(NAME_LIMIT),
          description: shortText,
          argumentHint: shortText.nullable(),
          // A project's own reads as the user's: the session doesn't tell the two apart.
          source: z.enum(['builtin', 'plugin', 'user', 'mcp']).catch('user'),
        })
        .transform(({ argumentHint, ...command }) => ({
          ...command,
          ...(argumentHint && { argumentHint }),
        })),
    )
    .optional(),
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
  scripts: z
    .array(
      z
        .object({
          id: z.string(),
          description: shortText,
          command: z.string().transform((text) => text.slice(0, COMMAND_LIMIT)),
          startedAt: z.number().nullable(),
        })
        .transform((script) => ({ ...script, watches: watchedArtifact(script.description) })),
    )
    // A session started by an older Dash has a mod that doesn't say.
    .default([]),
}) satisfies z.ZodType<LivePost>;

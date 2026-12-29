import { z } from 'zod';

/*
 * A line of a session's transcript file, and the blocks of its message. The
 * format is internal ("changes between versions", code.claude.com/docs/en/sessions),
 * so these hold only what Dash reads, as seen live (2.1.358).
 */

const blockSchema = z.looseObject({ type: z.string() });
const contentSchema = z.union([z.string(), z.array(blockSchema)]);
export type Content = z.output<typeof contentSchema>;

const originSchema = z.looseObject({
  kind: z.string(),
  name: z.string().optional(),
  body: z.string().optional(),
});
export type Origin = z.output<typeof originSchema>;

export const lineSchema = z.looseObject({
  uuid: z.string(),
  parentUuid: z.string().nullish(),
  /** Set where a compaction starts a new chain: what it follows. */
  logicalParentUuid: z.string().nullish(),
  type: z.string(),
  /** ISO, in UTC. */
  timestamp: z.string().optional().catch(undefined),
  subtype: z.string().optional(),
  isMeta: z.boolean().optional(),
  isSidechain: z.boolean().optional(),
  isCompactSummary: z.boolean().optional(),
  origin: originSchema.optional(),
  /** On a line of Claude's that `--fork-session` or `/branch` copied: the session it was written in. */
  requestSessionId: z.string().optional().catch(undefined),
  message: z.looseObject({ id: z.string().optional(), content: contentSchema }).optional(),
  content: z.unknown().optional(),
  attachment: z
    .looseObject({
      type: z.string(),
      prompt: contentSchema.optional().catch(undefined),
      origin: originSchema.optional(),
    })
    .optional(),
  toolUseResult: z.unknown().optional(),
  /** Set on a call that wasn't let run. */
  toolDenialKind: z.string().optional(),
});
export type Line = z.output<typeof lineSchema>;

/** The attachment that is a message sent while Claude worked. */
export const QUEUED_MESSAGE = 'queued_command';
/** The system line that holds a command the person ran, or what it printed. */
export const LOCAL_COMMAND = 'local_command';
/** The origin of a message another session sent. */
export const PEER = 'peer';
/** The denial of a call the person said no to. */
export const REFUSED_BY_PERSON = 'user-rejected';

/**
 * The system lines whose content is for the person. `bridge_status`: Remote
 * Control is on, and where; all that `/remote-control` prints.
 */
export const NOTICES: ReadonlySet<string> = new Set([
  'compact_boundary',
  'informational',
  'bridge_status',
]);

export const textBlock = z.looseObject({ type: z.literal('text'), text: z.string() });
/** A content's text, its blocks on lines of their own. */
export function textOf(content: Content): string {
  if (typeof content === 'string') return content;
  return content.flatMap((block) => textBlock.safeParse(block).data?.text ?? []).join('\n');
}
export const toolUseBlock = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z.string(),
  input: z.record(z.string(), z.unknown()),
});
export const toolResultBlock = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  content: contentSchema.optional(),
  is_error: z.boolean().optional(),
});

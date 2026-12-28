import { z } from 'zod';

/* Where a transcript names an artifact. */

/** The line Claude Code writes as it publishes one. The same without an address is a mere count of them. */
export const publishedSchema = z.looseObject({
  type: z.literal('frame-link'),
  frameUrl: z.string(),
  title: z.string().optional().catch(undefined),
});
export const messageSchema = z.looseObject({
  message: z.looseObject({ content: z.union([z.string(), z.array(z.looseObject({}))]) }),
});
/** claude.ai's own server, where a session has it in place of the Artifact tool, writes no line of its own. */
export const publishCallSchema = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z
    .string()
    .regex(/^mcp__claude-artifacts__(publish_files|publish_version|create_from_type)$/),
  input: z.looseObject({ title: z.string().optional().catch(undefined) }),
});
export const publishResultSchema = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  content: z.array(z.looseObject({ text: z.string().optional() })),
});

/** The address in what a publishing call printed. */
export const publishedAddress = (text: string): string | undefined =>
  /"url":"(https:\/\/[^"]+)"/.exec(text)?.[1];

/** The artifact a message says the person put in the session, on claude.ai or by its address. */
export function attachedArtifact(text: string): { url: string; title: string } | null {
  const [, url, title = ''] =
    /^<artifact-attached url="([^"]+)"(?: title="([^"]*)")?/.exec(text) ?? [];
  return url ? { url, title } : null;
}

const MARKS = ['"frame-link"', '<artifact-attached ', '"artifact_delete"', '__claude-artifacts__'];

/** Whether a line may name an artifact, but for a publishing call's result: a long transcript's others are not parsed. */
export const mayNameArtifact = (line: string) => MARKS.some((mark) => line.includes(mark));

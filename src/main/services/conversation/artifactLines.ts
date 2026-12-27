import { z } from 'zod';
import type { Artifact } from '@shared/conversation/artifact';

/** The line Claude Code writes as it publishes one. The same without an address is a mere count of them. */
const publishedSchema = z.looseObject({
  type: z.literal('frame-link'),
  frameUrl: z.string(),
  title: z.string().optional().catch(undefined),
});
const deletedSchema = z.looseObject({
  toolUseResult: z.looseObject({
    artifact_delete: z.looseObject({ url: z.string(), deleted: z.literal(true) }),
  }),
});
const messageSchema = z.looseObject({
  message: z.looseObject({ content: z.union([z.string(), z.array(z.looseObject({}))]) }),
});
const callSchema = z.looseObject({
  type: z.literal('tool_use'),
  id: z.string(),
  name: z.string(),
  input: z.looseObject({ title: z.string().optional().catch(undefined) }),
});
const resultSchema = z.looseObject({
  type: z.literal('tool_result'),
  tool_use_id: z.string(),
  content: z.array(z.looseObject({ text: z.string().optional() })),
});

/** The person put it in the session, on claude.ai or by its address. */
const ATTACHED = /^<artifact-attached url="([^"]+)"(?: title="([^"]*)")?/;
/** claude.ai's own server, where a session has it in place of the Artifact tool, writes no line of its own. */
const PUBLISHING = /^mcp__claude-artifacts__(publish_files|publish_version|create_from_type)$/;
const PUBLISHED_AT = /"url":"(https:\/\/[^"]+)"/;
/** What a line of any of these holds: a long transcript's others are not parsed. */
const MARKS = ['"frame-link"', '<artifact-attached ', '"artifact_delete"', '__claude-artifacts__'];

/** What a transcript line says of an artifact; an empty title where it names none. */
export type ArtifactWord = Pick<Artifact, 'url' | 'title'> & { isGone: boolean };

/**
 * Reads a transcript's lines in order for its artifacts. It holds the calls that
 * wait for their result, as the call has the title and the result the address.
 */
export class ArtifactLines {
  private readonly titles = new Map<string, string>();

  read(line: string): ArtifactWord[] {
    const isResult = () => [...this.titles.keys()].some((id) => line.includes(id));
    if (!MARKS.some((mark) => line.includes(mark)) && !isResult()) return [];
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      return [];
    }
    const published = publishedSchema.safeParse(json).data;
    if (published)
      return [{ url: published.frameUrl, title: published.title ?? '', isGone: false }];
    const deleted = deletedSchema.safeParse(json).data?.toolUseResult.artifact_delete;
    if (deleted) return [{ url: deleted.url, title: '', isGone: true }];
    const content = messageSchema.safeParse(json).data?.message.content ?? [];
    if (typeof content === 'string') {
      const [, url, title = ''] = ATTACHED.exec(content) ?? [];
      return url ? [{ url, title, isGone: false }] : [];
    }
    return content.flatMap((block) => this.publishedBy(block));
  }

  private publishedBy(block: unknown): ArtifactWord[] {
    const call = callSchema.safeParse(block).data;
    if (call && PUBLISHING.test(call.name)) this.titles.set(call.id, call.input.title ?? '');
    const result = resultSchema.safeParse(block).data;
    const title = result && this.titles.get(result.tool_use_id);
    if (!result || title === undefined) return [];
    this.titles.delete(result.tool_use_id);
    const url = result.content.flatMap(({ text }) => PUBLISHED_AT.exec(text ?? '')?.[1] ?? [])[0];
    return url ? [{ url, title, isGone: false }] : [];
  }
}

import type { Artifact } from '@shared/conversation/artifact';
import {
  artifactDeletedSchema,
  attachedArtifact,
  mayNameArtifact,
  messageSchema,
  publishCallSchema,
  publishedAddress,
  publishedSchema,
  publishResultSchema,
} from '@main/claudeContract/transcript';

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
    if (!mayNameArtifact(line) && !isResult()) return [];
    let json: { toolUseResult?: unknown } | null;
    try {
      json = JSON.parse(line);
    } catch {
      return [];
    }
    const published = publishedSchema.safeParse(json).data;
    if (published)
      return [{ url: published.frameUrl, title: published.title ?? '', isGone: false }];
    const deleted = artifactDeletedSchema.safeParse(json?.toolUseResult).data?.artifact_delete;
    if (deleted?.deleted) return [{ url: deleted.url, title: '', isGone: true }];
    const content = messageSchema.safeParse(json).data?.message.content ?? [];
    if (typeof content === 'string') {
      const attached = attachedArtifact(content);
      return attached ? [{ ...attached, isGone: false }] : [];
    }
    return content.flatMap((block) => this.publishedBy(block));
  }

  private publishedBy(block: unknown): ArtifactWord[] {
    const call = publishCallSchema.safeParse(block).data;
    if (call) this.titles.set(call.id, call.input.title ?? '');
    const result = publishResultSchema.safeParse(block).data;
    const title = result && this.titles.get(result.tool_use_id);
    if (!result || title === undefined) return [];
    this.titles.delete(result.tool_use_id);
    const url = result.content.flatMap(({ text }) => publishedAddress(text ?? '') ?? [])[0];
    return url ? [{ url, title, isGone: false }] : [];
  }
}

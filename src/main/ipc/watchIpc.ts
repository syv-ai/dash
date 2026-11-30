import type { WebContents } from 'electron';
import { z } from 'zod';
import type { WatchKind, WatchTopic } from '@shared/ipc';
import { handle } from './handle';
import { release, watchFor } from '@main/utils/senderWatches';

type TopicOf<K extends WatchKind> = Extract<WatchTopic, { kind: K }>;

/** How main holds one kind of watch topic for a page; each domain's `<domain>Ipc.ts` defines its own. */
export interface WatchTopicDef<K extends WatchKind> {
  /** The hold's `senderWatches` key: keys are global, so it carries its kind's prefix. */
  key(topic: TopicOf<K>, senderId: number): string;
  /** Refuses a hold by throwing an `IpcError`, before anything is held; a release skips it. */
  admit?(topic: TopicOf<K>): void;
  /** Starts the watch for its first holder; returns its stop. */
  start(topic: TopicOf<K>, sender: WebContents): () => void;
  /** False when the start armed nothing: the hold is let go, so a later hold tries again. */
  settled?(topic: TopicOf<K>): boolean;
}

export type WatchTopics = { readonly [K in WatchKind]: WatchTopicDef<K> };

const taskId = z.string().min(1);

const topicSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scratchpad'), taskId }),
  z.object({ kind: z.literal('git'), id: z.string(), cwd: z.string() }),
  z.object({ kind: z.literal('tree'), cwd: z.string() }),
  z.object({ kind: z.literal('ports'), taskId }),
  z.object({ kind: z.literal('drawerTabs'), taskId }),
  z.object({ kind: z.literal('health') }),
]);

/** `watch:hold` and `watch:release`: a page's holds on what main watches for it, ended with the page (`senderWatches`). */
export function registerWatchIpc(topics: WatchTopics): void {
  // TypeScript can't tie `topic.kind` to its def (a correlated union): the
  // def is the one of the topic's own kind.
  const defOf = (topic: WatchTopic) => topics[topic.kind] as WatchTopicDef<WatchKind>;

  handle('watch:hold', [topicSchema], (event, topic) => {
    const def = defOf(topic);
    def.admit?.(topic);
    const key = def.key(topic, event.sender.id);
    watchFor(event.sender, key, () => def.start(topic, event.sender));
    if (def.settled?.(topic) === false) release(event.sender, key);
    return { success: true };
  });

  handle('watch:release', [topicSchema], (event, topic) => {
    release(event.sender, defOf(topic).key(topic, event.sender.id));
    return { success: true };
  });
}

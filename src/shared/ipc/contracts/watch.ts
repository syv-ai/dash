import { z } from 'zod';
import { invoke, type DomainContract } from './define';

const taskId = z.string().min(1);

const watchTopicSchema = z.discriminatedUnion('kind', [
  /** The task session's scratchpad: its files, or a new session's folder (`agent:scratchpadChanged`). */
  z.object({ kind: z.literal('scratchpad'), taskId }),
  /** A checkout's git internals (`git:statusChanged`); a release reads only `id`. */
  z.object({ kind: z.literal('git'), id: z.string(), cwd: z.string() }),
  /** Entries under `cwd` coming, going or renamed, for the all-files tree (`editor:treeChanged`). */
  z.object({ kind: z.literal('tree'), cwd: z.string() }),
  /** The task's port liveness, and its `.dash/ports.json` watch. */
  z.object({ kind: z.literal('ports'), taskId }),
  /** The task's drawer tabs, for this page (`drawerTabs:changed`). */
  z.object({ kind: z.literal('drawerTabs'), taskId }),
  /** The task's conversation (`conversation:changed`). */
  z.object({ kind: z.literal('conversation'), taskId }),
  /** System health's live sampling, while the health popover is open. */
  z.object({ kind: z.literal('health') }),
]);

/** Something main watches or runs while a page holds it; a release names the same topic. */
export type WatchTopic = z.output<typeof watchTopicSchema>;

export type WatchKind = WatchTopic['kind'];

/**
 * Holds for a page: main starts a topic for its first holder and stops it once
 * the last lets go, reloads or closes (`main/utils/senderWatches.ts`).
 */
export const watchContract = {
  'watch:hold': invoke([watchTopicSchema]),
  'watch:release': invoke([watchTopicSchema]),
} satisfies DomainContract<'watch'>;

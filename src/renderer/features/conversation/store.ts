/**
 * Each task's conversation as read so far, a resource keyed by task: the newest
 * stretch first, then what the session writes after it (main watches the file
 * while a view shows it: `conversation:changed`) and what a person asks for
 * before it.
 */
import { caught } from '@shared/caught';
import type { Artifact } from '@shared/conversation/artifact';
import type { ConversationPage } from '@shared/conversation/transcript';
import {
  createResource,
  createWatch,
  ipc,
  isAbortError,
  problemOf,
  request,
  toast,
  useResource,
  useWatch,
  type Resource,
} from '@renderer/platform';
import { lookAgainForFiles } from './filePlaces';
import { dropLive } from './liveStore';

/** How long a conversation left is kept attached. */
const LINGER_MS = 60_000;

/** Components read it through `useConversation`. */
export const conversation: Resource<string, ConversationPage | null> = createResource({
  name: 'conversation.read',
  key: (taskId: string) => taskId,
  fetch: async (taskId: string) => {
    const held = conversation.get(taskId).data;
    if (!held) return request('conversation:read', { taskId, range: { at: 'newest' } });
    const { sessionId, end } = held;
    const page = await request('conversation:read', {
      taskId,
      range: { at: 'after', sessionId, offset: end },
    });
    // Another session, or a file written anew: what was read is no longer it.
    if (!page || page.sessionId !== sessionId || page.start !== end) return page;
    if (page.end === end) return held;
    if (page.entries.some(({ blocks }) => blocks.some(({ kind }) => kind === 'result'))) {
      lookAgainForFiles();
    }
    return { ...held, entries: [...held.entries, ...page.entries], end: page.end };
  },
  equal: Object.is,
  keep: 4,
});

/** The artifacts of each task's conversation, which its first lines may name: main reads all of it for them. */
export const artifacts: Resource<string, readonly Artifact[]> = createResource({
  name: 'conversation.artifacts',
  key: (taskId: string) => taskId,
  fetch: (taskId: string) => request('conversation:artifacts', { taskId }),
  keep: 4,
});

/** The title of an artifact the conversation itself doesn't name. */
const artifactTitle = createResource({
  name: 'conversation.artifactTitle',
  key: ({ taskId, url }: { taskId: string; url: string }) => `${taskId} ${url}`,
  fetch: (of: { taskId: string; url: string }) => request('conversation:artifactTitle', of),
  keep: 16,
});

const NO_ARTIFACTS: readonly Artifact[] = [];

export const useArtifacts = (taskId: string): readonly Artifact[] =>
  useResource(artifacts, taskId).data ?? NO_ARTIFACTS;

/** Takes an artifact off the conversation, until it is published or attached there again. */
export async function detachArtifact(taskId: string, url: string): Promise<void> {
  try {
    await request('conversation:detachArtifact', { taskId, url });
    artifacts.invalidate(taskId);
  } catch (err) {
    toast.failure('The artifact was not detached', err);
  }
}

/** What an artifact is called: as its conversation has it, or else another session of the task. */
export function useArtifactTitle(
  taskId: string,
  { url, title }: Pick<Artifact, 'url' | 'title'>,
): string {
  const other = useResource(artifactTitle, title ? null : { taskId, url }).data;
  return title || other || 'Artifact';
}

/** Read the stretch before what is held; a change that lands meanwhile only makes it start over. */
export async function showEarlier(taskId: string): Promise<void> {
  try {
    // A read on its way is let land: this one would take its place.
    await conversation.ensure(taskId);
    await conversation.refresh(taskId, async () => {
      const held = conversation.get(taskId).data;
      if (!held) return null;
      const { sessionId, start } = held;
      const page = await request('conversation:read', {
        taskId,
        range: { at: 'before', sessionId, offset: start },
      });
      if (!page || page.sessionId !== sessionId || page.end !== start) return page;
      return { ...held, entries: [...page.entries, ...held.entries], start: page.start };
    });
  } catch (err) {
    if (isAbortError(err)) return showEarlier(taskId);
    // The resource holds the failure, which the view shows.
    caught('conversation.showEarlier', err);
  }
}

const conversationWatch = createWatch<string>({
  key: (taskId) => taskId,
  // A task gone back to soon has its dock at once.
  lingerMs: LINGER_MS,
  start: async (taskId) => {
    await request('watch:hold', { kind: 'conversation', taskId });
    // What was written before main was watching.
    conversation.invalidate(taskId);
    artifacts.invalidate(taskId);
    return () => {
      dropLive(taskId);
      void ipc()
        .invoke('watch:release', { kind: 'conversation', taskId })
        .catch((err: unknown) => caught('conversation.release', err));
    };
  },
});

/** The task's conversation while mounted, kept up with its session: undefined until read, null before there is any. */
export function useConversation(taskId: string): {
  page: ConversationPage | null | undefined;
  error: string | null;
} {
  useWatch(conversationWatch, taskId);
  const state = useResource(conversation, taskId);
  return {
    page: state.data,
    error: state.status === 'error' ? problemOf(state.error).message : null,
  };
}

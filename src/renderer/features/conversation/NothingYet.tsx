import { MessagesSquare } from 'lucide-react';
import { createResource, request, useResource } from '@renderer/platform';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { EmptyState } from '@renderer/ui/primitives';
import { taskOfSession } from './taskOfSession';

/** The session a task is still to get its copy of, asked again once the task is in another session of its own. */
const copyToCome = createResource<{ taskId: string; inSession: string | null }, string | null>({
  name: 'conversation.copyToCome',
  key: ({ taskId, inSession }) => `${taskId} ${inSession}`,
  fetch: ({ taskId }) => request('conversation:copyToCome', { taskId }),
  staleMs: 0,
});

/** A conversation before its first message: empty, or a copy that Claude Code writes with that message. */
export function NothingYet({ taskId }: { taskId: string }) {
  const inSession = useProjects((s) => selectTaskById(s, taskId)?.sessionId ?? null);
  const copy = useResource(copyToCome, { taskId, inSession });
  const from = useResource(taskOfSession, copy.data ?? null);
  const name = useProjects((s) => (from.data ? selectTaskById(s, from.data)?.name : undefined));
  // Which of the two it is comes a moment later: better nothing till then than the wrong one.
  if (copy.status === 'loading' || copy.status === 'idle' || from.status === 'loading') return null;
  return (
    <EmptyState
      icon={<MessagesSquare size={14} strokeWidth={1.8} />}
      title={
        copy.data ? `Starts with ${name ?? 'another task'}'s conversation` : 'Nothing said yet'
      }
      description={
        copy.data
          ? 'It shows here once you send your first message.'
          : 'What you and Claude say shows here.'
      }
    />
  );
}

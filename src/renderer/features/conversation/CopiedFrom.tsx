import { createResource, request, useResource } from '@renderer/platform';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { Marker, MarkerContent, TextLink } from '@renderer/ui/primitives';

/** The task a session is of; null for none Dash knows. */
const taskOfSession = createResource<string, string | null>({
  name: 'conversation.taskOfSession',
  key: (sessionId) => sessionId,
  fetch: (sessionId) => request('conversation:taskOfSession', { sessionId }),
});

/** Where a conversation goes on from the copy it began as, with the way to the task that was copied. */
export function CopiedFrom({ taskId, sessionId }: { taskId: string; sessionId: string }) {
  const { data: from } = useResource(taskOfSession, sessionId);
  const task = useProjects((s) => (from ? selectTaskById(s, from) : undefined));
  if (from === undefined) return null;
  return (
    <Marker variant="separator">
      <MarkerContent>
        {from === taskId ? (
          'Continues from an earlier conversation of this task'
        ) : !task ? (
          'Continues from another conversation'
        ) : (
          <>
            Continues from{' '}
            {task.archivedAt ? (
              task.name
            ) : (
              <TextLink
                title="Open that task"
                onClick={() => useProjects.getState().selectTask(task.projectId, task.id)}
              >
                {task.name}
              </TextLink>
            )}
          </>
        )}
      </MarkerContent>
    </Marker>
  );
}

import { useProjects } from '@renderer/state/projects';
import { bus, toast, type Unsubscribe } from '@renderer/platform';

/** The notice is the toast's whole message, so it keeps a paragraph; a conflict
 *  toast quotes only a line of text (`QUOTE_CHARS`, 80). */
const NOTICE_CHARS = 300;

/**
 * A task's notice (`dashctl tasks notify`) that no watch took: held for the
 * next watch, and shown here so it isn't missed, one toast per task.
 */
export function showHeldNotices(): Unsubscribe {
  const unseen = new Map<string, number>();
  return bus.on('tasks:noticeHeld', ({ taskId, projectId, taskName, text }) => {
    const count = (unseen.get(taskId) ?? 0) + 1;
    unseen.set(taskId, count);
    toast.offer(
      count === 1
        ? `${taskName} sent a notice no one was watching for`
        : `${taskName} sent ${count} notices no one was watching for`,
      {
        key: `task-notice-${taskId}`,
        description: text.length > NOTICE_CHARS ? `${text.slice(0, NOTICE_CHARS)}…` : text,
        sticky: true,
        onDismiss: () => unseen.delete(taskId),
        action: {
          label: 'Open task',
          onClick: () => useProjects.getState().selectTask(projectId, taskId),
        },
      },
    );
  });
}

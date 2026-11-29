import { useProjects } from '@renderer/state/projects';
import { bus, toast, type Unsubscribe } from '@renderer/platform';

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
        description: text.length > 300 ? `${text.slice(0, 300)}…` : text,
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

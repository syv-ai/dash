import { useProjects } from '@renderer/state/projects';
import { bus, toast, type Unsubscribe } from '@renderer/platform';

/**
 * A task's notice (`dashctl tasks notify`) that no watch of whoever messaged
 * it took: Dash holds it for their next watch, and shows it here so it isn't
 * missed. One toast per task, updated in place with the latest and a count,
 * until the person closes it or opens the task.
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

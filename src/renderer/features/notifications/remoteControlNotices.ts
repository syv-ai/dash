import { useProjects } from '@renderer/state/projects';
import { bus, toast, type Unsubscribe } from '@renderer/platform';

/** A task's remote control went off, didn't come back or came back unasked: one toast per task. */
export function showRemoteControlNotices(): Unsubscribe {
  return bus.on('pty:remoteControlNotice', ({ taskId, projectId, title, description }) => {
    toast.offer(title, {
      key: `remote-control-${taskId}`,
      description,
      sticky: true,
      action: {
        label: 'Open task',
        onClick: () => useProjects.getState().selectTask(projectId, taskId),
      },
    });
  });
}

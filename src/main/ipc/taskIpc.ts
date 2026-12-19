import { taskContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { knownTask } from './known';
import { TaskService } from '@main/services/tasks';
import { DatabaseService } from '@main/db';
import { messageAddresses, sessionLastActiveMs } from '@main/services/claude';

/** A project's tasks from the task dialog and sidebar; TaskService does the lifecycle. */
export function registerTaskIpc(): void {
  implement(taskContract, {
    'task:list': (_event, projectId) => DatabaseService.getTasks(projectId),
    'task:reorder': (_event, projectId, orderedTaskIds) =>
      DatabaseService.reorderTasks(projectId, orderedTaskIds),
    // The pane that mounts next starts the session (and runs the trust
    // prompt if the folder needs it).
    'task:create': (_event, input) =>
      TaskService.create(input, { startSession: false, source: 'ui' }),
    'task:delete': (_event, id, options) => TaskService.delete(id, options ?? {}),
    'task:archive': (_event, id) => TaskService.archive(id),
    'task:restore': (_event, id) => TaskService.restore(id),
    'task:update': (_event, { taskId, patch }) => TaskService.update(taskId, patch),
    // When the task's conversation last changed: its transcript's mtime.
    'task:lastActive': (_event, id) => sessionLastActiveMs(knownTask(id)),
    // Read at the moment of copying: the socket changes whenever the session restarts.
    'task:messageAddresses': (_event, id) => messageAddresses(knownTask(id).jobId),
  });
}

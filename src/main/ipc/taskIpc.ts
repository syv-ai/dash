import { taskContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { knownProject, knownTask } from './known';
import {
  archiveTask,
  conversationMoves,
  createTask,
  deleteTask,
  restoreTask,
  updateTask,
} from '@main/services/tasks';
import { databaseService } from '@main/db';
import { readLinkedItems } from '@main/services/forge';
import { liveSessions, messageAddresses, sessionsLastActiveMs } from '@main/services/claude';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import { isControlSupported } from '@main/utils/controlSupport';
import { sessionRollover, taskSessionService } from '@main/services/session';
import type { ConversationsPort } from './ports';

/** A project's tasks from the task dialog and sidebar; taskLifecycle does the lifecycle. */
export function registerTaskIpc({ conversations }: { conversations: ConversationsPort }): void {
  implement(taskContract, {
    'task:list': (_event, projectId) => databaseService.getTasks(projectId),
    'task:reorder': (_event, projectId, orderedTaskIds) =>
      databaseService.reorderTasks(projectId, orderedTaskIds),
    // The pane that mounts next starts the session (and runs the trust
    // prompt if the folder needs it).
    'task:create': async (_event, input) => {
      const { projectId, linkedItems } = input;
      const { items, unread, refused } = linkedItems
        ? await readLinkedItems(knownProject({ id: projectId }), linkedItems)
        : { items: undefined, unread: [], refused: [] };
      // None left: stored as a task without links, not as an empty list.
      const created = await createTask(
        { ...input, linkedItems: items?.length ? items : undefined },
        { startSession: false, source: 'ui' },
      );
      return { ...created, unread, refused };
    },
    'task:delete': async (_event, id, options) => {
      await deleteTask(id, options ?? {});
    },
    'task:archive': async (_event, id, options) => {
      await archiveTask(id, options);
    },
    'task:restore': (_event, id) => restoreTask(id),
    'task:dropPendingPrompt': async (_event, { taskId }) => ({
      dropped: (await taskSessionService.dropPendingPrompt(knownTask(taskId).id)) !== null,
    }),
    'task:update': (_event, { taskId, patch }) => {
      const updated = updateTask(taskId, patch);
      if (patch.showConversation !== undefined) {
        void sessionRollover.check();
        conversations.reopenAll();
      }
      return updated;
    },
    // When each task's conversation last changed: its transcript's mtime.
    'task:lastActive': (_event, ids) =>
      sessionsLastActiveMs(ids.flatMap((id) => databaseService.getTask(id) ?? [])),
    'task:moveConversation': (_event, { taskId, accountId, from }) =>
      conversationMoves.move(knownTask(taskId).id, accountId, from),
    // Read at the moment of copying: the socket changes whenever the session restarts.
    'task:messageAddresses': (_event, id) => messageAddresses(liveSessions()(knownTask(id))),
    'task:orchestrator': () => {
      // Rows an earlier run left on a platform without the control API stay, unserved.
      if (!isControlSupported()) return null;
      const project = databaseService.getProject(ORCHESTRATOR_PROJECT_ID);
      const task = databaseService.getTask(ORCHESTRATOR_TASK_ID);
      return project && task ? { project, task } : null;
    },
    'task:invocation': (_event, { taskId, ...draft }) =>
      taskSessionService.invocation(knownTask(taskId).id, draft),
  });
}

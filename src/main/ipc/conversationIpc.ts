import { conversationContract } from '@shared/ipc/contracts';
import {
  conversationService,
  readConversation,
  watchConversation,
} from '@main/services/conversation';
import { listSessionNames } from '@main/services/claude';
import { pluginDirsOf } from '@shared/pluginDirs';
import { sendTo } from '@main/utils/broadcast';
import { implement } from './implement';
import { knownTask } from './known';
import type { WatchTopicDef } from './watchIpc';

/** A task's conversation and its dock, kept up while the page shows it. */
export const conversationWatch: WatchTopicDef<'conversation'> = {
  key: ({ taskId }, senderId) => `conversation:${senderId}:${taskId}`,
  start: ({ taskId }, sender) => {
    const stopReading = watchConversation(knownTask(taskId), () =>
      sendTo(sender, 'conversation:changed', { taskId }),
    );
    const stopDock = conversationService.show(taskId, (dock) =>
      sendTo(sender, 'conversation:dock', { taskId, dock }),
    );
    return () => {
      stopReading();
      stopDock();
    };
  },
};

export function registerConversationIpc(): void {
  implement(conversationContract, {
    'conversation:read': (_event, { taskId, range }) => readConversation(knownTask(taskId), range),
    'conversation:names': (_event, { taskId }) => {
      const task = knownTask(taskId);
      return listSessionNames(task.path, pluginDirsOf(task.extraArgs));
    },
    'conversation:reopen': (_event, { taskId }) => conversationService.reopen(taskId),
    'conversation:send': (_event, { taskId, ...message }) =>
      conversationService.send(taskId, message),
    'conversation:act': (_event, { taskId, rev, action }) =>
      conversationService.act(taskId, rev, action),
    'conversation:interrupt': (_event, { taskId }) => conversationService.interrupt(taskId),
    'conversation:cycleMode': (_event, { taskId }) => conversationService.cycleMode(taskId),
  });
}

import { conversationContract } from '@shared/ipc/contracts';
import {
  conversationService,
  readConversation,
  watchConversation,
} from '@main/services/conversation';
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
    'conversation:reopen': (_event, { taskId }) => conversationService.reopen(taskId),
    'conversation:send': (_event, { taskId, text }) => conversationService.send(taskId, text),
    'conversation:act': (_event, { taskId, rev, action }) =>
      conversationService.act(taskId, rev, action),
    'conversation:interrupt': (_event, { taskId }) => conversationService.interrupt(taskId),
    'conversation:cycleMode': (_event, { taskId }) => conversationService.cycleMode(taskId),
  });
}

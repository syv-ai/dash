import { conversationContract } from '@shared/ipc/contracts';
import { readConversation, watchConversation } from '@main/services/conversation';
import { sendTo } from '@main/utils/broadcast';
import { implement } from './implement';
import { knownTask } from './known';
import type { WatchTopicDef } from './watchIpc';

/** A task's conversation, watched while the page shows it. */
export const conversationWatch: WatchTopicDef<'conversation'> = {
  key: ({ taskId }, senderId) => `conversation:${senderId}:${taskId}`,
  start: ({ taskId }, sender) =>
    watchConversation(knownTask(taskId), () => sendTo(sender, 'conversation:changed', { taskId })),
};

export function registerConversationIpc(): void {
  implement(conversationContract, {
    'conversation:read': (_event, { taskId, range }) => readConversation(knownTask(taskId), range),
  });
}

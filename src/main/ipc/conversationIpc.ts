import { conversationContract } from '@shared/ipc/contracts';
import {
  conversationService,
  detachArtifact,
  liveConversations,
  readArtifacts,
  readArtifactTitle,
  readConversation,
  watchConversation,
} from '@main/services/conversation';
import { homeOf, listSessionNames, readPromptHistory } from '@main/services/claude';
import { owedCopy } from '@main/services/session';
import { pluginDirsOf } from '@shared/pluginDirs';
import { databaseService } from '@main/db';
import { sendTo } from '@main/utils/broadcast';
import { implement } from './implement';
import { knownTask } from './known';
import type { WatchTopicDef } from './watchIpc';

/** A task's conversation, what its session does right now and its dock, kept up while the page shows it. */
export const conversationWatch: WatchTopicDef<'conversation'> = {
  key: ({ taskId }, senderId) => `conversation:${senderId}:${taskId}`,
  start: ({ taskId }, sender) => {
    const changed = () => sendTo(sender, 'conversation:changed', { taskId });
    const stopReading = watchConversation(knownTask(taskId), changed);
    const stopHearing = liveConversations.onWritten(taskId, changed);
    const stopDock = conversationService.show(taskId, (dock, claude) =>
      sendTo(sender, 'conversation:dock', { taskId, dock, claude }),
    );
    const stopLive = liveConversations.follow(taskId, (update) =>
      sendTo(sender, 'conversation:live', { taskId, update }),
    );
    return () => {
      stopLive();
      stopHearing();
      stopReading();
      stopDock();
    };
  },
};

export function registerConversationIpc(): void {
  implement(conversationContract, {
    'conversation:read': (_event, { taskId, range }) => readConversation(knownTask(taskId), range),
    'conversation:artifacts': (_event, { taskId }) => readArtifacts(knownTask(taskId)),
    'conversation:detachArtifact': (_event, { taskId, url }) =>
      detachArtifact(knownTask(taskId), url),
    'conversation:artifactTitle': (_event, { taskId, url }) =>
      readArtifactTitle(knownTask(taskId), url),
    'conversation:copyToCome': (_event, { taskId }) => owedCopy(taskId),
    'conversation:taskOfSession': (_event, { sessionId }) =>
      databaseService.getTaskOfSession(sessionId),
    'conversation:names': (_event, { taskId }) => {
      const task = knownTask(taskId);
      return listSessionNames(
        homeOf(task),
        task.path,
        pluginDirsOf(task.extraArgs),
        liveConversations.commandsOf(taskId),
      );
    },
    'conversation:reopen': (_event, { taskId }) => conversationService.reopen(taskId),
    'conversation:send': (_event, { taskId, ...message }) =>
      conversationService.send(taskId, message),
    'conversation:history': (_event, { taskId }) => readPromptHistory(knownTask(taskId)),
    'conversation:takeBack': (_event, { taskId }) => conversationService.takeBack(taskId),
    'conversation:act': (_event, { taskId, rev, action }) =>
      conversationService.act(taskId, rev, action),
    'conversation:showRunning': (_event, { taskId, words }) =>
      conversationService.showRunning(taskId, words),
    'conversation:interrupt': (_event, { taskId }) => conversationService.interrupt(taskId),
    'conversation:cycleMode': (_event, { taskId }) => conversationService.cycleMode(taskId),
    'conversation:pressInPane': (_event, { taskId, button }) =>
      conversationService.pressInPane(taskId, button),
  });
}

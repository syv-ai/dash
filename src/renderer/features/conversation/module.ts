import { bus, onSelect, type StoreModule } from '@renderer/platform';
import { useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { sessionRegistry, setTaskTyper } from '@renderer/features/terminal/browser';
import { takeDock, takeVersion } from './dockStore';
import { takeLive } from './liveStore';
import { artifacts, conversation } from './store';
import { showsConversation } from './showsConversation';
import { typeIntoBox } from './typeIntoBox';

/** Keeps the conversations up with their sessions, and takes the agents' terminals'
 *  place while sessions show as conversations: the text meant for a session goes to
 *  its message box, and the terminals are let go. */
export const conversationModule: StoreModule = {
  name: 'conversation',
  after: ['projects', 'terminal'],
  init({ add }) {
    add(
      bus.on('conversation:changed', ({ taskId }) => {
        conversation.invalidate(taskId);
        artifacts.invalidate(taskId);
      }),
    );
    add(
      bus.on('conversation:dock', ({ taskId, dock, claude }) => {
        takeVersion(taskId, claude);
        takeDock(taskId, dock);
      }),
    );
    add(bus.on('conversation:live', ({ taskId, update }) => takeLive(taskId, update)));
    setTaskTyper(typeIntoBox);
    add(() => setTaskTyper(null));
    const letGo = () => sessionRegistry.disposeAgents(showsConversation);
    add(onSelect(useSettings, (s) => s.showConversation, letGo));
    add(onSelect(useProjects, (s) => s.tasksByProject, letGo));
  },
};

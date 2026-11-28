import { bus, type StoreModule } from '@renderer/platform';
import { useCommentsStore } from './commentsStore';

/**
 * The comments boot module. An agent's draft or a submit changes the loaded
 * task's comments behind the editor's back; main says so, and the store
 * refetches them.
 */
export const commentsModule: StoreModule = {
  name: 'comments',
  init({ add }) {
    add(
      bus.on('diffComments:changed', ({ taskId }) => {
        const store = useCommentsStore.getState();
        if (store.taskId === taskId) void store.reload();
      }),
    );
  },
};

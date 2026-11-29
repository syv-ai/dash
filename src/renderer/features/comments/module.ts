import { onBuffer } from '@renderer/features/editor';
import { bus, type StoreModule } from '@renderer/platform';
import { useCommentsStore } from './commentsStore';

/**
 * The comments boot module. An agent's draft or a submit changes the loaded
 * task's comments behind the editor's back; main says so, and the store
 * refetches them. And where a file's unsaved edits moved its comments is
 * saved with the file, or dropped with the edits (D98).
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
    add(
      onBuffer({
        saved: (buffer) => void useCommentsStore.getState().saveMoves(buffer),
        discarded: (buffer) => useCommentsStore.getState().dropMoves(buffer),
      }),
    );
  },
};

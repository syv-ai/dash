import { onBuffer } from '@renderer/features/editor';
import { bus, type StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { commentCommands } from './commands';
import { afterDiscard } from './binding/rangeTracker';
import { useCommentsStore } from './commentsStore';

/**
 * The comments boot module. An agent's draft or a submit changes a held
 * task's comments behind the editor's back; main says so, and the store
 * refetches them. And where a file's unsaved edits moved its comments is
 * saved with the file, as they were when the save began, or dropped with the
 * edits. Its commands: ⌘. and Send notes.
 */
export const commentsModule: StoreModule = {
  name: 'comments',
  after: ['keyboard'],
  init({ add }) {
    add(commands.register(commentCommands));
    add(
      bus.on(
        'diffComments:changed',
        ({ taskId }) => void useCommentsStore.getState().reload(taskId),
      ),
    );
    add(
      onBuffer({
        saving: (buffer) => useCommentsStore.getState().stageMoves(buffer),
        saved: (buffer) => void useCommentsStore.getState().saveMoves(buffer),
        saveFailed: (buffer) => void useCommentsStore.getState().unstageMoves(buffer),
        discarded: (buffer) =>
          afterDiscard(
            buffer,
            (placed) => void useCommentsStore.getState().dropMoves(buffer, placed),
          ),
      }),
    );
  },
};

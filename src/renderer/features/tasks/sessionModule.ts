import type { StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { taskSessionCommands } from './sessionCommands';

/** The task session's commands. Browser-only (they restart through xterm's
 *  registry), so it boots from `browser.ts`. */
export const taskSessionModule: StoreModule = {
  name: 'taskSession',
  after: ['projects', 'runtime', 'keyboard', 'terminal'],
  init({ add }) {
    add(commands.register(taskSessionCommands));
  },
};

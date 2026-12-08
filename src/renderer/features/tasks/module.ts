import type { StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { taskCommands } from './commands';
import { autoSleep } from './autoSleeper';
import { kickWizards } from './wizardKick';

/** What follows the active task and its sessions: the setup wizards' kickoff and auto-sleep; and the task commands. */
export const tasksModule: StoreModule = {
  name: 'tasks',
  after: ['projects', 'runtime', 'keyboard'],
  init({ add }) {
    add(commands.register(taskCommands));
    add(kickWizards());
    add(autoSleep());
  },
};

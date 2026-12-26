import type { StoreModule } from '@renderer/platform';
import { commands } from '@renderer/state/keyboard';
import { taskCommands } from './commands';
import { autoSleep } from './autoSleeper';
import { followConversations } from './heldReadings';
import { kickWizards } from './wizardKick';
import { sleepOrchestratorWhenOff } from './orchestratorSleep';

/** What follows the active task and its sessions: the setup wizards' kickoff,
 *  auto-sleep, the orchestrator's sleep when it is turned off and what a conversation holds a task to; and the task commands. */
export const tasksModule: StoreModule = {
  name: 'tasks',
  after: ['accounts', 'projects', 'runtime', 'keyboard'],
  init({ add }) {
    add(commands.register(taskCommands));
    add(kickWizards());
    add(autoSleep());
    add(sleepOrchestratorWhenOff());
    add(followConversations());
  },
};

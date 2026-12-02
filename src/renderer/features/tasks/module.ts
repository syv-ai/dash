import type { StoreModule } from '@renderer/platform';
import { autoSleep } from './autoSleeper';
import { kickWizards } from './wizardKick';

/** What follows the active task and its sessions: the setup wizards' kickoff and auto-sleep. */
export const tasksModule: StoreModule = {
  name: 'tasks',
  after: ['projects', 'runtime'],
  init({ add }) {
    add(kickWizards());
    add(autoSleep());
  },
};

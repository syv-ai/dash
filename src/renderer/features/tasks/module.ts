import type { StoreModule } from '@renderer/platform';
import { kickWizards } from './wizardKick';

/** What follows the active task and its sessions: the side-car wizards. */
export const tasksModule: StoreModule = {
  name: 'tasks',
  after: ['projects', 'runtime'],
  init({ add }) {
    add(kickWizards());
  },
};

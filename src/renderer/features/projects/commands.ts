import type { StoreModule } from '@renderer/platform';
import { commands, type Command } from '@renderer/state/keyboard';
import { openAddProject } from './dialogFlows';

export const projectCommands: readonly Command[] = [
  {
    id: 'project.openFolder',
    label: 'Open folder',
    category: 'Navigation',
    keys: { darwin: ['Meta+o'], other: ['Ctrl+o'] },
    run: openAddProject,
  },
];

/** The project commands' registration: the feature keeps no other state of its own. */
export const projectCommandsModule: StoreModule = {
  name: 'projectCommands',
  after: ['keyboard'],
  init({ add }) {
    add(commands.register(projectCommands));
  },
};

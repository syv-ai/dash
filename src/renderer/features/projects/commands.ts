import type { StoreModule } from '@renderer/platform';
import { commands, type Command } from '@renderer/state/keyboard';
import { useProjects } from '@renderer/state/projects';
import { openAddProject, openProjectSettings } from './dialogFlows';

const projects = () => useProjects.getState();

export const projectCommands: readonly Command[] = [
  {
    id: 'project.openFolder',
    label: 'Open folder',
    category: 'Navigation',
    keys: { darwin: ['Meta+o'], other: ['Ctrl+o'] },
    run: openAddProject,
  },
  {
    id: 'project.settings',
    label: 'Project settings',
    category: 'Navigation',
    enabled: () => projects().activeProjectId !== null,
    run: () => openProjectSettings(projects().activeProjectId!),
  },
  {
    id: 'project.show',
    label: 'Show project overview',
    category: 'Navigation',
    enabled: () => projects().activeProjectId !== null && projects().activeTaskId !== null,
    run: () => projects().setActiveTask(null),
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

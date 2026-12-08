import type { Command } from '@renderer/state/keyboard';
import { useProjects } from '@renderer/state/projects';
import { openTaskSettings } from './dialogFlows';

const activeTaskId = () => useProjects.getState().activeTaskId;

export const taskCommands: readonly Command[] = [
  {
    id: 'task.settings',
    label: 'Task settings',
    category: 'Tasks',
    enabled: () => activeTaskId() !== null,
    run: () => openTaskSettings(activeTaskId()!),
  },
];

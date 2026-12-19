import type { Command } from '@renderer/state/keyboard';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import { activityOf, canRestartSession, restartSession } from './restartSession';

const activeTaskId = () => useProjects.getState().activeTaskId;

/** The task commands that drive its session through xterm's registry, so
 *  they can't sit with `taskCommands` on the Node-safe index. */
export const taskSessionCommands: readonly Command[] = [
  {
    id: 'task.restartSession',
    label: 'Restart session',
    category: 'Tasks',
    enabled: () => {
      const id = activeTaskId();
      const task = id ? selectTaskById(useProjects.getState(), id) : undefined;
      return !!task && canRestartSession(task, activityOf(task.id));
    },
    run: () => void restartSession(activeTaskId()!),
  },
];

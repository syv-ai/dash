import type { StoreModule } from '@renderer/platform';
import { onTaskTerminalsReleased } from '@renderer/state/projects';
import { sessionRegistry } from './engine/SessionRegistry';

/** Disposes the terminals a task lets go of (put to sleep, archived, deleted):
 *  the agent's, its shells and, when it is gone, its service tabs, whose PTYs
 *  main has killed. */
export const terminalModule: StoreModule = {
  name: 'terminal',
  after: ['projects'],
  init(scope) {
    scope.add(
      onTaskTerminalsReleased(({ taskId, services }) => {
        void sessionRegistry.dispose(taskId);
        void sessionRegistry.disposeTaskShells(taskId);
        if (services) void sessionRegistry.disposeByPrefix(`service:${taskId}:`);
      }),
    );
  },
};

import { bus, devMemoryProbe, type StoreModule } from '@renderer/platform';
import { onTaskTerminalsReleased } from '@renderer/state/projects';
import { sessionRegistry } from './engine/SessionRegistry';
import { syncKeptTerminals } from './engine/keptTerminalsSync';

/** Disposes the terminals a task lets go of (put to sleep, archived, deleted):
 *  the agent's, its shells and, when it is gone, its service tabs, whose PTYs
 *  main has killed. Restarts a task's terminals when the ports wizard asks
 *  (its DONE screen's restart), so they pick up the new port env vars.
 *  Applies "Terminals kept ready". */
export const terminalModule: StoreModule = {
  name: 'terminal',
  after: ['projects'],
  init({ add }) {
    add(
      onTaskTerminalsReleased(({ taskId, services }) => {
        void sessionRegistry.dispose(taskId);
        void sessionRegistry.disposeTaskShells(taskId);
        if (services) void sessionRegistry.disposeByPrefix(`service:${taskId}:`);
      }),
    );
    add(syncKeptTerminals());
    add(bus.on('ports:restart-task', (taskId) => void sessionRegistry.restartAllForTask(taskId)));
    if (import.meta.env.DEV) {
      add(devMemoryProbe('terminals', () => sessionRegistry.memoryStats()));
    }
  },
};

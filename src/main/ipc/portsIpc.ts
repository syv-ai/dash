import { portsContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import { knownTask } from './known';
import type { LinksPort } from './ports';
import type { WatchTopicDef } from './watchIpc';
import {
  WorkspacePortsRuntime,
  portLivenessService,
  portsConfigWatcher,
} from '@main/services/ports';
import { isWatched } from '@main/utils/senderWatches';

const watchKey = (taskId: string) => `ports:${taskId}`;

/** Probe the task's ports, if a page watches it; a list alone starts no probing. */
function rearm(taskId: string, ports: { hostPort: number }[]): void {
  if (!isWatched(watchKey(taskId))) return;
  portLivenessService.watchTask(
    taskId,
    ports.map((p) => p.hostPort),
  );
}

/** The task's port liveness, probed while the page holds it. Every hold arms the task's .dash/ports.json watch. */
export const portsWatch: WatchTopicDef<'ports'> = {
  key: ({ taskId }) => watchKey(taskId),
  admit: ({ taskId }) => {
    portsConfigWatcher.watch(taskId, knownTask(taskId).path);
  },
  start: ({ taskId }) => {
    portLivenessService.watchTask(
      taskId,
      WorkspacePortsRuntime.getPortsForTask(taskId).map((p) => p.hostPort),
    );
    return () => portLivenessService.unwatchTask(taskId);
  },
};

export function registerPortsIpc(links: Pick<LinksPort, 'openWeb'>): void {
  implement(portsContract, {
    'ports:list': (_event, taskId) => {
      const ports = WorkspacePortsRuntime.getPortsForTask(taskId);
      // The port set may have changed since the watch began (a config edit).
      rearm(taskId, ports);
      return ports;
    },
    'ports:refresh': (_event, taskId) => {
      const ports = WorkspacePortsRuntime.setupTask({
        taskId,
        worktreePath: knownTask(taskId).path,
      });
      rearm(taskId, ports);
      return ports;
    },
    'ports:getLiveness': (_event, taskId) => portLivenessService.getStates(taskId),
    'ports:openUrl': (_event, port) => links.openWeb(`http://localhost:${port}`),
  });
}

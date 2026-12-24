import { memoryContract } from '@shared/ipc/contracts';
import { implement } from './implement';
import * as fs from 'fs';
import { shell } from 'electron';
import { IpcError } from './validate';
import {
  deleteMemory,
  memoryDates,
  readProjectMemory,
  resolveMemoryDir,
  markMemorySeen,
  newMemoryCounts,
} from '@main/services/memory';
import { knownProject } from './known';

export function registerMemoryIpc(): void {
  implement(memoryContract, {
    'memory:get': (_event, { projectPath }) => {
      const project = knownProject({ path: projectPath });
      return readProjectMemory(project.path, (dir) => memoryDates.record(project.id, dir));
    },
    'memory:newCounts': () => newMemoryCounts(),
    // The Agent tab's Memory pane was looked at.
    'memory:markSeen': (_event, { projectId }) => ({
      seenBefore: markMemorySeen(knownProject({ id: projectId }).id),
    }),
    'memory:delete': async (_event, { projectPath, file }) => {
      const project = knownProject({ path: projectPath }).path;
      await deleteMemory(project, file, (full) => shell.trashItem(full));
    },
    'memory:openDir': async (_event, { projectPath }) => {
      const dir = await resolveMemoryDir(knownProject({ path: projectPath }).path);
      if (!fs.existsSync(dir)) throw new IpcError(`No memory folder at ${dir}`, 'NOT_FOUND');
      const failure = await shell.openPath(dir);
      if (failure) throw new IpcError(failure, 'UNAVAILABLE');
    },
  });
}

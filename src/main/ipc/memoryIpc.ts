import { handle } from './handle';
import * as fs from 'fs';
import * as path from 'path';
import { shell } from 'electron';
import { z } from 'zod';
import { errorResponse, ipcError } from './validate';
import {
  deleteMemory,
  readProjectMemory,
  resolveMemoryDir,
  markMemorySeen,
  newMemoryCounts,
} from '@main/services/memory';
import { knownProject } from './known';

export const memoryProjectArgsSchema = z.object({
  projectPath: z.string().refine((p) => path.isAbsolute(p), 'must be an absolute path'),
});

/** A file of the memory folder itself, by name; MemoryService checks it is a memory. */
const memoryDeleteArgsSchema = memoryProjectArgsSchema.extend({ file: z.string().min(1) });

export function registerMemoryIpc(): void {
  handle('memory:get', [memoryProjectArgsSchema], async (_event, { projectPath }) => ({
    success: true,
    data: await readProjectMemory(knownProject({ path: projectPath }).path),
  }));

  handle('memory:newCounts', async () => {
    try {
      return { success: true, data: await newMemoryCounts() };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // The project's memory was looked at (the Agent tab's Memory pane): its memories are no longer new.
  handle('memory:markSeen', [z.object({ projectId: z.string() })], (_event, { projectId }) => {
    markMemorySeen(knownProject({ id: projectId }).id);
    return { success: true, data: null };
  });

  // The Memory pane's Delete: to the OS trash, so it can be put back.
  handle('memory:delete', [memoryDeleteArgsSchema], async (_event, { projectPath, file }) => {
    const project = knownProject({ path: projectPath }).path;
    await deleteMemory(project, file, (full) => shell.trashItem(full));
    return { success: true, data: null };
  });

  // Reveal the folder in the OS file manager. The dir is recomputed here, not
  // taken from the renderer, so this can only ever open a memory folder.
  handle('memory:openDir', [memoryProjectArgsSchema], async (_event, { projectPath }) => {
    const dir = await resolveMemoryDir(knownProject({ path: projectPath }).path);
    if (!fs.existsSync(dir)) return ipcError(`No memory folder at ${dir}`, 'NOT_FOUND');
    const failure = await shell.openPath(dir);
    if (failure) return ipcError(failure, 'UNKNOWN');
    return { success: true, data: null };
  });
}

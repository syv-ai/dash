import { handle } from './handle';
import * as fs from 'fs';
import * as path from 'path';
import { shell } from 'electron';
import { z } from 'zod';
import { IpcError, errorResponse, ipcError } from './validate';
import {
  deleteMemory,
  readProjectMemory,
  resolveMemoryDir,
  markMemorySeen,
  newMemoryCounts,
} from '@main/services/memory';
import { DatabaseService } from '@main/db';

export const memoryProjectArgsSchema = z.object({
  projectPath: z.string().refine((p) => path.isAbsolute(p), 'must be an absolute path'),
});

/** A file of the memory folder itself, by name; MemoryService checks it is a memory. */
const memoryDeleteArgsSchema = memoryProjectArgsSchema.extend({ file: z.string().min(1) });

/**
 * The memory channels all name a project: the path must be one of Dash's own
 * projects, so the renderer can't point these handlers at the memory of an
 * arbitrary folder.
 */
function dashProject(channel: string, projectPath: string): string {
  if (!DatabaseService.getProjects().some((p) => p.path === projectPath)) {
    throw new IpcError(
      `Invalid IPC arguments for ${channel}: projectPath is not a Dash project`,
      'VALIDATION',
    );
  }
  return projectPath;
}

export function registerMemoryIpc(): void {
  handle('memory:get', [memoryProjectArgsSchema], async (_event, { projectPath }) => ({
    success: true,
    data: await readProjectMemory(dashProject('memory:get', projectPath)),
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
    if (DatabaseService.getProjects().some((p) => p.id === projectId)) markMemorySeen(projectId);
    return { success: true, data: null };
  });

  // The Memory pane's Delete: to the OS trash, so it can be put back.
  handle('memory:delete', [memoryDeleteArgsSchema], async (_event, { projectPath, file }) => {
    const project = dashProject('memory:delete', projectPath);
    await deleteMemory(project, file, (full) => shell.trashItem(full));
    return { success: true, data: null };
  });

  // Reveal the folder in the OS file manager. The dir is recomputed here, not
  // taken from the renderer, so this can only ever open a memory folder.
  handle('memory:openDir', [memoryProjectArgsSchema], async (_event, { projectPath }) => {
    const dir = await resolveMemoryDir(dashProject('memory:openDir', projectPath));
    if (!fs.existsSync(dir)) return ipcError(`No memory folder at ${dir}`, 'NOT_FOUND');
    const failure = await shell.openPath(dir);
    if (failure) return ipcError(failure, 'UNKNOWN');
    return { success: true, data: null };
  });
}

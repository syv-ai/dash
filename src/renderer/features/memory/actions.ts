/**
 * What the Agent tab asks main to do with a project's memory. A failure is
 * toasted, not dropped; the memory list follows main's watch either way.
 */
import { request, toast } from '@renderer/platform';

export async function revealMemoryFolder(projectPath: string): Promise<void> {
  try {
    await request('memory:openDir', { projectPath });
  } catch (error) {
    toast.failure('Couldn’t reveal the memory folder', error);
  }
}

/** Open a memory file in the person's own editor, for where there is no task's editor to show it in. */
export async function openMemoryOutside(dir: string, filePath: string): Promise<void> {
  try {
    await request('app:openInEditor', { cwd: dir, filePath });
  } catch (error) {
    toast.failure('Couldn’t open the memory', error);
  }
}

/** Move a memory file to the Trash (main drops its index line too). */
export async function deleteMemory(projectPath: string, file: string): Promise<void> {
  try {
    await request('memory:delete', { projectPath, file });
  } catch (error) {
    toast.failure('Couldn’t delete the memory', error);
  }
}

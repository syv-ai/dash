/**
 * What the Agent tab asks main to do with a project's memory. A failure is
 * toasted, not dropped; the memory list follows main's watch either way.
 */
import { ipc, toast, unwrap } from '@renderer/platform';

export async function revealMemoryFolder(projectPath: string): Promise<void> {
  try {
    unwrap(await ipc().memoryOpenDir({ projectPath }));
  } catch (error) {
    toast.failure('Couldn’t reveal the memory folder', error);
  }
}

/** Move a memory file to the Trash (main drops its index line too). */
export async function deleteMemory(projectPath: string, file: string): Promise<void> {
  try {
    unwrap(await ipc().memoryDelete({ projectPath, file }));
  } catch (error) {
    toast.failure('Couldn’t delete the memory', error);
  }
}

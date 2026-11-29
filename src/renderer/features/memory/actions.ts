/**
 * What the Agent tab asks main to do with a project's memory. A failure is
 * toasted, not dropped; the memory list follows main's watch either way.
 */
import { ipc, toast } from '@renderer/platform';

async function attempt(
  action: Promise<{ success: boolean; error?: string }>,
  fallback: string,
): Promise<void> {
  try {
    const res = await action;
    if (!res.success) toast.error(res.error || fallback);
  } catch (err) {
    console.error(fallback, err);
    toast.error(fallback);
  }
}

export function revealMemoryFolder(projectPath: string): Promise<void> {
  return attempt(ipc().memoryOpenDir({ projectPath }), 'Could not reveal the memory folder');
}

/** Move a memory file to the Trash (main drops its index line too). */
export function deleteMemory(projectPath: string, file: string): Promise<void> {
  return attempt(ipc().memoryDelete({ projectPath, file }), 'Could not delete the memory');
}

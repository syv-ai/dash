import { ipc } from '@renderer/platform';

/** `git init` in a folder; throws with main's error. */
export async function initGitRepo(path: string): Promise<void> {
  const resp = await ipc().gitInit(path);
  if (!resp.success) throw new Error(resp.error || 'git init failed');
}

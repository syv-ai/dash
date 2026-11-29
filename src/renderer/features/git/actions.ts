/**
 * What the git views do to a checkout. Each takes the folder it acts in from
 * the status or row it was asked from, never the active task's at the time:
 * a row shown for one task must not act in another (G1). Each then reads that
 * folder's status again through `gitStatus`, so the read is ordered with the
 * poll's.
 */
import { ipc } from '@renderer/platform';
import { gitStatus } from './gitStore';

/** `git init` in a folder; throws with main's error. */
export async function initGitRepo(path: string): Promise<void> {
  const resp = await ipc().gitInit(path);
  if (!resp.success) throw new Error(resp.error || 'git init failed');
}

/** Read `cwd`'s status after an action; its failure is the status's to carry. */
const reread = (cwd: string): Promise<void> =>
  gitStatus.refresh(cwd).then(
    () => {},
    () => {},
  );

export async function stageFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  await ipc().gitStageFiles({ cwd, filePaths });
  await reread(cwd);
}

export async function unstageFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  await ipc().gitUnstageFiles({ cwd, filePaths });
  await reread(cwd);
}

export async function stageAll(cwd: string): Promise<void> {
  await ipc().gitStageAll(cwd);
  await reread(cwd);
}

export async function unstageAll(cwd: string): Promise<void> {
  await ipc().gitUnstageAll(cwd);
  await reread(cwd);
}

export async function discardFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  await ipc().gitDiscardFiles({ cwd, filePaths });
  await reread(cwd);
}

export async function addToGitignore(cwd: string, filePath: string): Promise<void> {
  const res = await ipc().gitignoreAdd({ cwd, filePath });
  if (!res.success) console.error('[gitignore] add failed', res.error);
  await reread(cwd);
}

/** Push `cwd`'s branch; throws with main's error. */
export async function push(cwd: string): Promise<void> {
  const res = await ipc().gitPush(cwd);
  if (!res.success) throw new Error(res.error || 'Push failed');
  await reread(cwd);
}

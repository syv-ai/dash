/**
 * What the git views do to a checkout. Each takes the folder it acts in from
 * the status or row it was asked from, never the active task's at the time:
 * a row shown for one task must not act in another (G1). Each then reads that
 * folder's status again through `gitStatus`, so the read is ordered with the
 * poll's.
 */
import type { GitIndexOp, GitIndexRequest, IpcResponse } from '@shared/types';
import { ipc, toast } from '@renderer/platform';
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

/** Run a stage, unstage or discard and reread `cwd`; a failure says so in a toast and answers false. */
async function act(
  cwd: string,
  verb: string,
  what: string,
  run: Promise<IpcResponse<unknown>>,
): Promise<boolean> {
  const res = await run;
  if (!res.success) toast.error(`Couldn’t ${verb} ${what}`, { description: res.error });
  await reread(cwd);
  return res.success;
}

/** "app.ts", or "3 files". */
const named = ([first, ...rest]: readonly string[]) =>
  rest.length ? `${rest.length + 1} files` : first!.slice(first!.lastIndexOf('/') + 1);

/** Stage or unstage `paths` ('all' for every change) and reread `cwd`. */
function index(cwd: string, op: GitIndexOp, paths: GitIndexRequest['paths']): Promise<boolean> {
  const what = paths === 'all' ? 'the changes' : named(paths);
  return act(cwd, op, what, ipc().gitIndex({ cwd, op, paths }));
}

/** False when git refused, which the toast has said; no files is nothing refused. */
export async function stageFiles(cwd: string, filePaths: string[]): Promise<boolean> {
  return filePaths.length === 0 || index(cwd, 'stage', filePaths);
}

export async function unstageFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length > 0) await index(cwd, 'unstage', filePaths);
}

export async function stageAll(cwd: string): Promise<void> {
  await index(cwd, 'stage', 'all');
}

export async function unstageAll(cwd: string): Promise<void> {
  await index(cwd, 'unstage', 'all');
}

export async function discardFiles(cwd: string, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  await act(cwd, 'discard', named(filePaths), ipc().gitDiscardFiles({ cwd, filePaths }));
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

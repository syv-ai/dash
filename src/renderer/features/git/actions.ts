/**
 * What the git views do to a checkout. Each takes the folder it acts in from
 * the status or row it was asked from, never the active task's at the time:
 * a row shown for one task must not act in another. Each then reads that
 * folder's status again through `gitStatus`, so the read is ordered with the
 * poll's.
 */
import type { GitIndexOp, GitIndexRequest } from '@shared/git';
import type { IpcResponse } from '@shared/ipcResponse';
import { ipc, problemOf, request, toast, unwrap } from '@renderer/platform';
import { gitStatus } from './gitStore';

/** `git init` in a folder; throws main's failure. */
export async function initGitRepo(path: string): Promise<void> {
  await request('git:init', path);
}

/** Read `cwd`'s status after an action; its failure is the status's to carry. */
const reread = (cwd: string): Promise<void> =>
  gitStatus.refresh(cwd).then(
    () => {},
    () => {},
  );

/** Run a change to `cwd`'s files and reread it; a failure says so in a toast
 *  titled `failed` and answers false. */
async function act(cwd: string, failed: string, run: Promise<IpcResponse>): Promise<boolean> {
  let done = true;
  try {
    unwrap(await run);
  } catch (error) {
    const { message, link } = problemOf(error);
    toast.error(failed, { description: message, link });
    done = false;
  }
  await reread(cwd);
  return done;
}

/** "app.ts", or "3 files". */
const named = ([first, ...rest]: readonly string[]) =>
  rest.length ? `${rest.length + 1} files` : first!.slice(first!.lastIndexOf('/') + 1);

/** Stage or unstage `paths` ('all' for every change) and reread `cwd`. */
function index(cwd: string, op: GitIndexOp, paths: GitIndexRequest['paths']): Promise<boolean> {
  const what = paths === 'all' ? 'the changes' : named(paths);
  return act(cwd, `Couldn’t ${op} ${what}`, ipc().invoke('git:index', { cwd, op, paths }));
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
  await act(
    cwd,
    `Couldn’t discard ${named(filePaths)}`,
    ipc().invoke('git:discardFiles', { cwd, filePaths }),
  );
}

export async function addToGitignore(cwd: string, filePath: string): Promise<void> {
  await act(
    cwd,
    `Couldn’t add ${named([filePath])} to .gitignore`,
    ipc().invoke('git:gitignoreAdd', { cwd, filePath }),
  );
}

/** Push `cwd`'s branch; throws main's failure (an `IpcFailure`, with its `link`). */
export async function push(cwd: string): Promise<void> {
  await request('git:push', cwd);
  await reread(cwd);
}

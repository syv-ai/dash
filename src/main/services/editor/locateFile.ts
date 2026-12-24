import { promises as fs } from 'fs';
import path from 'path';
import type { LocatedFile } from '@shared/editor';
import { IpcError } from '@main/utils/errors';
import { resolveFrom } from '@main/utils/projectPaths';

/** What puts a mark before a path that isn't the file's: a mention (`@src/a.ts`), a git diff (`b/src/a.ts`). */
const PATH_MARK = /^(?:@|[ab]\/)/;

/** Errors that say the path names nothing; any other (no access) is the caller's to tell. */
const ABSENT = new Set(['ENOENT', 'ENOTDIR', 'ENAMETOOLONG']);

async function kindOf(abs: string): Promise<'file' | 'folder' | null> {
  try {
    const stat = await fs.stat(abs);
    return stat.isFile() ? 'file' : stat.isDirectory() ? 'folder' : null;
  } catch (err: unknown) {
    if (ABSENT.has((err as NodeJS.ErrnoException).code ?? '')) return null;
    throw err;
  }
}

/** The computer a Windows network path names (`\\server\share\…`); null for any other path. */
const shareHost = (p: string): string | null =>
  process.platform === 'win32' ? (/^[\\/]{2}([^\\/]+)/.exec(p)?.[1]?.toLowerCase() ?? null) : null;

/**
 * Refuses a share on a computer none of `from` is on. Any program can print a
 * path, and looking there sends that computer the person's Windows login.
 */
async function refuseOtherShare(filePath: string, from: readonly string[]): Promise<void> {
  const host = shareHost(filePath);
  if (host === null) return;
  for (const dir of from) {
    // A mapped drive (`Z:`) is on a share too: its real path names it.
    const real = await fs.realpath(dir).catch(() => dir);
    if (shareHost(dir) === host || shareHost(real) === host) return;
  }
  throw new IpcError("Dash doesn't open files on a network share the task isn't on.", 'VALIDATION');
}

/**
 * The file a path in some text names: absolute, from the home folder (`~/`),
 * or in the first of the `from` folders that has it. The path as written wins
 * over the one behind a mark. On Windows a path on a network share is looked
 * for only when one of `from` is on that computer.
 */
export async function locateFile(filePath: string, from: readonly string[]): Promise<LocatedFile> {
  await refuseOtherShare(filePath, from);
  const names = [filePath, filePath.replace(PATH_MARK, '')];
  const places = names.flatMap((name) => from.map((dir) => resolveFrom(path.resolve(dir), name)));
  let folder = false;
  for (const abs of new Set(places)) {
    const kind = await kindOf(abs);
    if (kind === 'file') return { found: 'file', path: abs };
    folder ||= kind === 'folder';
  }
  return { found: folder ? 'folder' : 'nothing' };
}

import { promises as fs } from 'fs';
import path from 'path';
import type { LocatedFile } from '@shared/editor';
import { IpcError } from '@main/utils/errors';
import { resolveFrom } from '@main/utils/projectPaths';
import { fromMsysPath } from '@shared/paths';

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

/** WSL's files are this computer's, under either name Windows has for them. */
const WSL_HOSTS = new Set(['wsl$', 'wsl.localhost']);

/** The other computer a Windows network path names (`\\server\share\…`); null for any other path. */
function shareHost(p: string): string | null {
  if (process.platform !== 'win32') return null;
  const host = /^[\\/]{2}([^\\/]+)/.exec(p)?.[1]?.toLowerCase();
  return host && !WSL_HOSTS.has(host) ? host : null;
}

/**
 * Refuses `places` on a computer none of `from` is on. Any program can print a
 * path, or report one as its folder, and looking there sends that computer the
 * person's Windows login.
 */
async function refuseOtherShares(places: readonly string[], from: readonly string[]) {
  const hosts = new Set(places.map(shareHost));
  hosts.delete(null);
  if (hosts.size === 0) return;
  for (const dir of from) {
    hosts.delete(shareHost(dir));
    // A mapped drive (`Z:`) is on a share too: its real path names it.
    hosts.delete(shareHost(await fs.realpath(dir).catch(() => dir)));
  }
  if (hosts.size > 0) {
    throw new IpcError(
      "Dash doesn't open files on a network share the task isn't on.",
      'VALIDATION',
    );
  }
}

/**
 * The file a path in some text names: absolute, from the home folder (`~/`),
 * or in the first folder that has it: `reported`, where a program says it is,
 * then the `from` ones. The path as written wins over the one behind a mark. On
 * Windows a path on a network share is looked for only when one of `from` is on
 * that computer, whatever `reported` says.
 */
export async function locateFile(
  filePath: string,
  from: readonly string[],
  reported?: string,
): Promise<LocatedFile> {
  const written = [filePath, filePath.replace(PATH_MARK, '')];
  const names = process.platform === 'win32' ? written.map(fromMsysPath) : written;
  const dirs = reported === undefined ? from : [reported, ...from];
  const places = names.flatMap((name) => dirs.map((dir) => resolveFrom(path.resolve(dir), name)));
  await refuseOtherShares(places, from);
  let folder = false;
  for (const abs of new Set(places)) {
    const kind = await kindOf(abs);
    if (kind === 'file') return { found: 'file', path: abs };
    folder ||= kind === 'folder';
  }
  return { found: folder ? 'folder' : 'nothing' };
}

import { promises as fs } from 'fs';
import path from 'path';
import type { LocatedFile } from '@shared/editor';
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

/**
 * The file a path in some text names: absolute, from the home folder (`~/`),
 * or in the first of the `from` folders that has it. The path as written wins
 * over the one behind a mark.
 */
export async function locateFile(filePath: string, from: readonly string[]): Promise<LocatedFile> {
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

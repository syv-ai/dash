import { existsSync, statSync } from 'fs';
import { randomBytes } from 'crypto';
import os from 'os';
import path from 'path';
import type { PathFacts } from '@shared/pathFacts';
import type { Project } from '@shared/types';
import { homeRelative } from '@shared/paths';
import { projectAtPath, realPath } from '@main/utils/projectPaths';
import { hasGit, mainCheckout } from '@main/services/git';

/**
 * A path from the New Project dialog, made absolute: `~` is the home folder.
 * Anything else relative is refused; the dialog has no working directory.
 */
export function expandUserPath(
  input: string,
  home = os.homedir(),
  windows = process.platform === 'win32',
): string {
  const s = input.trim();
  const fromHome = homeRelative(s, windows);
  const expanded = fromHome === null ? s : path.join(home, fromHome);
  if (!path.isAbsolute(expanded)) throw new Error(`Not a full path: ${input}`);
  return path.resolve(expanded);
}

/** The folder name a clone of `url` gets: its last path segment, without `.git`. */
export function repoNameFromUrl(url: string): string {
  const urlPath = url.replace(/\.git$/, '').replace(/\/$/, '');
  return urlPath.split('/').pop() || 'project';
}

/** `base`, or `base` with a random suffix when `parentDir` already has it. */
export function uniqueFolderName(parentDir: string, base: string): string {
  if (!existsSync(path.join(parentDir, base))) return base;
  return `${base}-${randomBytes(2).toString('hex')}`;
}

function statOrNull(p: string) {
  try {
    return statSync(p);
  } catch {
    return null;
  }
}

/**
 * What a typed path is on disk, and whether it already belongs to a project
 * (the same rule as `dashctl projects add`): the facts `classifySource` needs.
 */
export function inspectPath(
  input: string,
  projects: Project[],
  opts: { home?: string; checkoutOf?: (dir: string) => string | null } = {},
): PathFacts {
  const trimmed = input.trim();
  const abs = expandUserPath(trimmed, opts.home);
  const stat = statOrNull(abs);
  const isDirectory = stat?.isDirectory() ?? false;
  const owner = isDirectory
    ? projectAtPath(projects, abs, opts.checkoutOf ?? mainCheckout)
    : undefined;
  let project: PathFacts['project'] = null;
  if (owner) {
    const root = realPath(owner.path);
    const target = realPath(abs);
    project = {
      id: owner.id,
      name: owner.name,
      relation:
        root === target ? 'same' : target.startsWith(root + path.sep) ? 'inside' : 'worktree',
      archived: owner.archivedAt != null,
    };
  }
  return {
    input: trimmed,
    path: abs,
    exists: stat !== null,
    isDirectory,
    isGitRepo: isDirectory && hasGit(abs),
    parentExists: statOrNull(path.dirname(abs))?.isDirectory() ?? false,
    project,
  };
}

import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Project } from '@shared/types';

/*
 * Paths and the projects they belong to, for `--project` (control/cli.ts),
 * `projects add` (control/capabilities/projects.ts) and the New Project
 * dialog (services/projects/projectSourcePaths.ts). Node built-ins only: which git
 * checkout a worktree belongs to is the caller's `checkoutOf`
 * (services/git/gitPresence `mainCheckout`, which spawns git).
 */

/** `p` with symlinks resolved, when it exists. */
export function realPath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** A path as the caller typed it, made absolute: `~` is the home folder, a relative path is `cwd`'s. */
export function resolveFrom(cwd: string, ref: string): string {
  const expanded =
    ref === '~' || ref.startsWith('~/') ? path.join(os.homedir(), ref.slice(1)) : ref;
  return path.resolve(cwd, expanded);
}

/**
 * The project an absolute path belongs to: the project's folder or one inside
 * it (the deepest project wins), or else a git worktree whose main checkout is
 * the project, wherever it is.
 */
export function projectAtPath(
  projects: Project[],
  absPath: string,
  checkoutOf: (dir: string) => string | null,
): Project | undefined {
  const target = realPath(absPath);
  const roots = projects.map((p) => ({ p, root: realPath(p.path) }));
  const containing = roots
    .filter(({ root }) => target === root || target.startsWith(root + path.sep))
    .sort((a, b) => b.root.length - a.root.length)[0];
  if (containing) return containing.p;
  const main = checkoutOf(target);
  if (main === null) return undefined;
  const mainRoot = realPath(main);
  return roots.find(({ root }) => root === mainRoot)?.p;
}

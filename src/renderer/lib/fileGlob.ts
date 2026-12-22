import { trimEnd } from '@shared/trimChars';
import picomatch from 'picomatch/posix';

/** A search query holding `*` or `?` is a glob over paths, not a fuzzy name. */
export const isGlobQuery = (query: string): boolean => /[*?]/.test(query);

/** Whether a `/`-joined path matches `pattern` (picomatch's syntax, case
 *  ignored). One without a `/` matches a name at any depth (`*.ts`), as
 *  .gitignore reads it. */
export function globMatcher(pattern: string): (path: string) => boolean {
  const glob = pattern.trim();
  // picomatch applies `basename` to an array's every pattern, slashed ones too, so each gets its own.
  const match = picomatch(glob, { basename: !glob.includes('/'), dot: true, nocase: true });
  // Its matcher's second argument asks for a result object: never pass it `filter`'s index.
  return (path) => match(path);
}

/**
 * The paths "Files to include" keeps: a comma-separated list of globs, an
 * entry with no `*` or `?` naming a file or folder at any depth (`src`,
 * `docs/api`), as VS Code reads it. Null when the list is empty.
 */
export function includeMatcher(include: string): ((path: string) => boolean) | null {
  const matchers = include
    .split(',')
    .map((entry) => trimEnd(entry.trim().replace(/^\.\//, ''), '/'))
    .filter((entry) => entry !== '')
    .flatMap((entry) => (isGlobQuery(entry) ? [entry] : [`**/${entry}`, `**/${entry}/**`]))
    .map(globMatcher);
  return matchers.length > 0 ? (path) => matchers.some((match) => match(path)) : null;
}

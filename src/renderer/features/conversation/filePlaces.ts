import type { LocatedFile } from '@shared/editor';
import { createResource, request } from '@renderer/platform';

/*
 * The files a conversation names, looked for where a click on one would look
 * (`editor:locateFile`), so a path is a link only where the click opens it.
 */

/** A path, and the line and column written after it. */
export interface FilePlace {
  filePath: string;
  line?: number;
  col?: number;
}

/** `src/a.ts`, `a.ts:12`, `a.ts:12:3`, `a.ts:12-20`, `a.ts#L12-L20`; only a drive's colon is part of the path. */
const PLACE =
  /^((?:[A-Za-z]:(?=[\\/]))?[^\s:#]+)(?::(\d+)(?::(\d+))?(?:-\d+)?|#L(\d+)(?:-L?\d+)?)?$/;

/** The place all of `text` names, as inline code or a link's address does; null where it can't be a file's. */
export function placeOf(text: string): FilePlace | null {
  const [, filePath, line, col, anchor] = PLACE.exec(text) ?? [];
  // A bare word (`useState`) is asked of nobody.
  if (!filePath || !/[./\\]/.test(filePath)) return null;
  const at = line ?? anchor;
  return { filePath, line: at ? Number(at) : undefined, col: col ? Number(col) : undefined };
}

export const locatedFiles = createResource<{ cwd: string; filePath: string }, LocatedFile>({
  name: 'conversation.locatedFiles',
  key: ({ cwd, filePath }) => JSON.stringify([cwd, filePath]),
  // One drawn again soon (a reply once it is recorded) is a link at once.
  staleMs: 60_000,
  keep: 200,
  fetch: ({ cwd, filePath }) => request('editor:locateFile', { filePath, from: [cwd] }),
});

/** Look again for the files that weren't there: a call that ended may have written them. */
export const lookAgainForFiles = (): void =>
  locatedFiles.invalidate((key) => locatedFiles.get(key).data?.found !== 'file');

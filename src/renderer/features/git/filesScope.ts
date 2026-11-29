/*
 * Normal mode's Files scope ("All files" off or on). The user's pick is kept
 * per task in renderer storage (`dash:files-scope:<task id>`, like the
 * editor's tabs); until one, Files follows `defaultFilesScope`.
 */

import { storage, type StorageKey } from '@renderer/platform';

/** What Files lists: the working tree's changes, or every file with them. */
export type FilesScope = 'changed' | 'all';

/** Files' scope until the user picks one: the changes when there are any,
 *  else the whole repo. Null while the task's status loads. */
export function defaultFilesScope(changeCount: number | null): FilesScope | null {
  if (changeCount === null) return null;
  return changeCount > 0 ? 'changed' : 'all';
}

/** A stored scope, or null for none (or one this build doesn't know). */
export function parseFilesScope(raw: string | null): FilesScope | null {
  return raw === 'changed' || raw === 'all' ? raw : null;
}

const scopeKey = (taskId: string): StorageKey<FilesScope | null> => ({
  name: `dash:files-scope:${taskId}`,
  decode: parseFilesScope,
  encode: (scope) => scope ?? '',
});

export function loadFilesScope(taskId: string): FilesScope | null {
  return storage.get(scopeKey(taskId));
}

export function saveFilesScope(taskId: string, scope: FilesScope): void {
  storage.set(scopeKey(taskId), scope);
}

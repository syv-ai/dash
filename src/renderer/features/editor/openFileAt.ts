import type { OpenOptions } from '@renderer/features/files';
import { focus } from '@renderer/state/keyboard';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { editorPaneId } from './paneIds';
import { useEditors } from './editorsStore';
import { useEditorTabs } from './editorTabsStore';
import type { TextRange } from '@renderer/lib';
import { isAbsolutePath, pathIn } from '@shared/paths';
import type { Task } from '@shared/types';

/**
 * Open a file in the active task's editor (opening the editor if it is
 * closed, and expanding the task sidebar if it is narrow) and, with `range`,
 * reveal and select it there once it shows. The entry point for
 * go-to-definition and links into code.
 *
 * It opens as the focused group's preview, unless `opts` say how: a list's
 * Enter (`{ focus: true }`) keeps the tab and goes into the editor, as it does
 * for a file.
 *
 * `path` is absolute or relative to the task's worktree. Returns false, doing
 * nothing, when there is no active task or the file is outside its worktree.
 */
export function openFileAt(
  path: string,
  range?: TextRange,
  opts: OpenOptions = { preview: true },
): boolean {
  const task = selectActiveTask(useProjects.getState());
  if (!task) return false;
  const rel = isAbsolutePath(path) ? pathIn(task.path, path) : path;
  if (!rel) return false;
  openTabAt(task, rel, range, opts);
  return true;
}

/**
 * `openFileAt` for a tab's own path: worktree-relative, or absolute for a
 * file the task keeps outside its worktree (its scratchpad, its project's
 * memory), which opens plain.
 */
export function openTabAt(
  task: Pick<Task, 'id' | 'path'>,
  tabPath: string,
  range?: TextRange,
  opts: OpenOptions = { preview: true },
): void {
  const tabs = useEditorTabs.getState();
  tabs.load(task.id, true);
  if (range) tabs.openAt(task.id, tabPath, range, opts);
  else tabs.open(task.id, tabPath, opts);

  showEditor(task);
  // The group may mount only once the editor has opened: `enter` waits for it.
  if (opts.focus) focus.enter(editorPaneId(useEditorTabs.getState().layouts[task.id]!.focused));
}

/** Open `task`'s editor on its tabs if it is closed; the sidebar expands to show it. */
export function showEditor(task: Pick<Task, 'path'>): void {
  const editors = useEditors.getState();
  const open = editors.byCwd[task.path];
  if (!open || open.hidden) editors.open({ cwd: task.path, filePath: '' });
}

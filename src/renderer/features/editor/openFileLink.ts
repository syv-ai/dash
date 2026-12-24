import { errorText } from '@renderer/lib';
import { request, toast } from '@renderer/platform';
import { selectActiveTask, useProjects } from '@renderer/state/projects';
import { useSettings } from '@renderer/state/settings';
import { linkRange } from '@renderer/features/terminal';
import { pathIn } from '@shared/paths';
import { visibleText } from '@shared/visibleText';
import { readStoredView } from './data/viewPersistence';
import { useEditors } from './editorsStore';
import { openTabAt } from './openFileAt';
import { WORKING_VIEW } from './types';

/** A path is as long as the link allows; a toast title isn't. */
const MAX_SHOWN_PATH = 120;

/**
 * Open the file a link names: in the task's own editor, at its line (Settings →
 * Editor › Open files in), or in the external editor when that's the choice or
 * the file is outside the active task's folder. A path that names no file says
 * so and opens nothing: the editor shows a missing file as an empty one.
 *
 * `cwd` is where the link was read; a relative path it doesn't have is looked
 * for in the task's folder, as an agent or a shell may have moved.
 */
export async function openFileLink(
  cwd: string,
  filePath: string,
  line?: number,
  col?: number,
): Promise<void> {
  // The task the link was clicked in: another may be open once main has answered.
  const task = selectActiveTask(useProjects.getState());
  try {
    const from = task && task.path !== cwd ? [cwd, task.path] : [cwd];
    const located = await request('editor:locateFile', { filePath, from });
    if (located.found !== 'file') {
      const shown = visibleText(filePath, MAX_SHOWN_PATH);
      toast.warning(
        located.found === 'folder'
          ? `${shown || cwd} is a folder, not a file.`
          : `There's no file at ${shown}.`,
      );
      return;
    }
    const rel = task && pathIn(task.path, located.path);
    if (task && rel && useSettings.getState().openFilesIn === 'dash') {
      openTabAt(task, rel, linkRange(line, col));
      // The link names the file on disk, which a commit's view may not have.
      if (readStoredView(task.path)?.kind === 'commit') {
        useEditors.getState().open({ cwd: task.path, filePath: '', initialView: WORKING_VIEW });
      }
      return;
    }
    await request('app:openInEditor', { cwd, filePath: located.path, line, col });
  } catch (error) {
    toast.error("Couldn't open the file", { description: errorText(error) });
  }
}

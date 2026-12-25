import { errorText } from '@renderer/lib';
import { request, toast } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { linkRange, type LinkFolders } from '@renderer/features/terminal';
import { pathIn } from '@shared/paths';
import type { Task } from '@shared/types';
import { visibleText } from '@shared/visibleText';
import { openTabAt } from './openFileAt';

/** A path is as long as the link allows; a toast title isn't. */
const MAX_SHOWN_PATH = 120;

/**
 * Open the file a link names: in the task's own editor, at its line (Settings →
 * Editor › Open files in), or in the external editor when that's the choice or
 * the file is outside `task`'s folder. A path that names no file says
 * so and opens nothing: the editor shows a missing file as an empty one.
 * The link means the file on disk, so its tab shows that over a commit's view.
 *
 * A relative path is looked for where the link was read, then in the task's
 * folder, as an agent or a shell may have moved.
 */
export async function openFileLink(
  task: Task | null,
  { cwd, reported }: LinkFolders,
  filePath: string,
  line?: number,
  col?: number,
): Promise<void> {
  try {
    const from = task && task.path !== cwd ? [cwd, task.path] : [cwd];
    const located = await request('editor:locateFile', { filePath, from, reported });
    if (located.found !== 'file') {
      const shown = visibleText(filePath, MAX_SHOWN_PATH);
      toast.warning(
        located.found === 'folder'
          ? `${shown || (reported ?? cwd)} is a folder, not a file.`
          : `Couldn't find ${shown}.`,
      );
      return;
    }
    const rel = task && pathIn(task.path, located.path);
    if (task && rel && useSettings.getState().openFilesIn === 'dash') {
      openTabAt(task, rel, linkRange(line, col), { preview: true, onDisk: true });
      return;
    }
    await request('app:openInEditor', { cwd, filePath: located.path, line, col });
  } catch (error) {
    toast.error("Couldn't open the file", { description: errorText(error) });
  }
}

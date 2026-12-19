import { ipc } from '@renderer/platform';
import { openFileAt } from './openFileAt';
import { useSettings } from '@renderer/state/settings';
import { linkRange, resolveLinkPath } from '@renderer/features/terminal';

/**
 * Open a file path clicked in a terminal: in the task's own editor, at its
 * line (Settings → Editor › Open files in), or in the external editor when
 * that's the choice or the file is outside the active task's folder.
 */
export async function openFileLink(
  cwd: string,
  filePath: string,
  line?: number,
  col?: number,
): Promise<void> {
  if (useSettings.getState().openFilesIn === 'dash') {
    const abs = resolveLinkPath(cwd, filePath);
    if (abs && openFileAt(abs, linkRange(line, col))) return;
  }
  const res = await ipc().invoke('app:openInEditor', { cwd, filePath, line, col });
  if (!res.success) console.warn('[openFileLink] openInEditor failed:', res.error);
}

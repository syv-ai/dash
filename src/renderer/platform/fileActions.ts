import { os } from '@renderer/lib';
import { ipc } from './ipc';
import { toast } from './toast';

/** Put `text` on the clipboard, quietly: the caller shows its own feedback. */
export function writeClipboard(text: string): void {
  ipc().send('app:clipboardWriteText', text);
}

/** Put `text` on the clipboard and say so (`what`: "relative path"). */
export function copyText(text: string, what: string): void {
  writeClipboard(text);
  toast.copied(what, text);
}

/** Show `path` in the system file manager ("Reveal in Finder"). */
export function revealInFolder(path: string): void {
  ipc().send('app:showItemInFolder', path);
}

/** The native folder picker: the folder chosen, or null when cancelled or failed. */
export async function pickFolder(): Promise<string | null> {
  const resp = await ipc().invoke('app:showOpenDialog');
  return (resp.success && resp.data?.[0]) || null;
}

/** The system file manager's name: "Finder", "File Explorer". */
export function fileManagerName(): string {
  if (os === 'darwin') return 'Finder';
  if (os === 'win32') return 'File Explorer';
  return 'file manager';
}

/** "Reveal in Finder", in the platform's words. */
export function revealLabel(): string {
  return `Reveal in ${fileManagerName()}`;
}

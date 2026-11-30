import { ipc } from './ipc';
import { toast } from './toast';

/** Put `text` on the clipboard, quietly: the caller shows its own feedback. */
export function writeClipboard(text: string): void {
  ipc().clipboardWriteText(text);
}

/** Put `text` on the clipboard and say so (`what`: "relative path"). */
export function copyText(text: string, what: string): void {
  writeClipboard(text);
  toast.copied(what, text);
}

/** Open `url` in the system browser (a PR's check run, a comment on the forge). */
export function openExternal(url: string): void {
  void ipc().openExternal(url);
}

/** Show `path` in the system file manager ("Reveal in Finder"). */
export function revealInFolder(path: string): void {
  ipc().showItemInFolder(path);
}

/** The native folder picker: the folder chosen, or null when cancelled or failed. */
export async function pickFolder(): Promise<string | null> {
  const resp = await ipc().showOpenDialog();
  return (resp.success && resp.data?.[0]) || null;
}

/** The system file manager's name: "Finder", "File Explorer". */
export function fileManagerName(): string {
  const platform = ipc().getPlatform();
  if (platform === 'darwin') return 'Finder';
  if (platform === 'win32') return 'File Explorer';
  return 'file manager';
}

/** "Reveal in Finder", in the platform's words. */
export function revealLabel(): string {
  return `Reveal in ${fileManagerName()}`;
}

/**
 * What a terminal does with a clicked file path: a port the app sets at boot
 * (main.tsx sets `openFileLink`, on the open task), so the terminal layer doesn't import the
 * editor and stores that opening a file needs (that import closed a cycle
 * back to projectsStore, which holds the session registry).
 */
export type FileLinkOpener = (
  cwd: string,
  filePath: string,
  line?: number,
  col?: number,
) => Promise<void>;

let opener: FileLinkOpener | null = null;

/** Sets the opener; main.tsx calls it once before rendering. */
export function setFileLinkOpener(next: FileLinkOpener): void {
  opener = next;
}

/** Opens a clicked path through the opener; nothing before one is set. */
export function openTerminalFileLink(
  cwd: string,
  filePath: string,
  line?: number,
  col?: number,
): Promise<void> {
  return opener ? opener(cwd, filePath, line, col) : Promise.resolve();
}

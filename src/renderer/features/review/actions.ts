import { ipc } from '@renderer/platform';

/** Open a page of the PR's forge (a check's run, a comment) in the system browser. */
export function openOnForge(url: string): void {
  void ipc().openExternal(url);
}

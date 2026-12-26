import type { WebFrameMain } from 'electron';
import { PAGE_SCHEME } from '@shared/htmlPages';

type Frame = Pick<WebFrameMain, 'url' | 'osProcessId' | 'isDestroyed'> & { parent: Frame | null };

/** The address of the served page `frame` is, or is inside of: a page can make frames of its own. */
function pageOf(frame: Frame): string | null {
  for (let at: Frame | null = frame; at && !at.isDestroyed(); at = at.parent) {
    if (at.url.startsWith(`${PAGE_SCHEME}://`)) return at.url;
  }
  return null;
}

/**
 * The processes of a window's frames: `pages`, those that hold served pages and
 * nothing else, with the file versions they show, and `others`, which hold
 * anything of Dash's and so are never to be ended.
 */
export function pageProcesses(
  mainFrame: { framesInSubtree: Frame[] },
  versionAt: (address: string) => string | undefined,
): { pages: Map<number, Set<string>>; others: Set<number> } {
  const pages = new Map<number, Set<string>>();
  const others = new Set<number>();
  for (const frame of mainFrame.framesInSubtree) {
    // A frame whose process was ended stays in the tree, and throws at every read.
    if (frame.isDestroyed()) continue;
    const pid = frame.osProcessId;
    // A frame without a process has 0, which to a kill is Dash's own group.
    if (pid <= 0) continue;
    const page = pageOf(frame);
    if (page === null) {
      others.add(pid);
      continue;
    }
    const versions = pages.get(pid) ?? new Set();
    const version = versionAt(page);
    if (version !== undefined) versions.add(version);
    pages.set(pid, versions);
  }
  for (const pid of others) pages.delete(pid);
  return { pages, others };
}

import { PAGE_SCHEME } from '@shared/htmlPages';

/*
 * What the app's window may navigate to (`window.ts`). Pure, so the rules are
 * tested without a window; a link leaving the app is the link opener's.
 */

const withoutHash = (url: string) => url.split('#')[0];

const pageHost = (url: string): string | null =>
  url.startsWith(`${PAGE_SCHEME}://`) ? new URL(url).host : null;

/** A frame about to go somewhere. */
export interface FrameMove {
  url: string;
  isMainFrame: boolean;
  /** Where the frame is now; empty before its first page. */
  from: string;
  /** The window's own page moves it, not what the frame shows. */
  byWindow: boolean;
}

/**
 * Whether a frame may go to `url`.
 * The window stays on the page it loaded (a dropped file or a stray link would
 * replace the app); a reload never asks. A subframe is only an editor preview:
 * its srcdoc document, whose untrusted links leave through the window-open
 * handler, or the page the window gave it (`HtmlPages`), which may load itself
 * again and no other page.
 */
export function mayNavigate({ url, isMainFrame, from, byWindow }: FrameMove): boolean {
  if (isMainFrame) return from !== '' && withoutHash(url) === withoutHash(from);
  if (url === 'about:srcdoc' || url === 'about:blank') return true;
  const page = pageHost(url);
  return page !== null && (byWindow || page === pageHost(from));
}

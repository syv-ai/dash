import { randomUUID } from 'crypto';
import { PAGE_SCHEME, SAID_PATH } from '@shared/htmlPages';

/**
 * What a page whose scripts run may do: its own inline scripts and styles, and
 * what is in the document itself. `eval` adds nothing to an inline script, and
 * template libraries need it. Sent as a header, so nothing in the page comes
 * before it. A policy doesn't cover WebRTC or name lookups: `pageLimits.ts` does.
 */
const policyOf = (images: string) =>
  [
    "default-src 'none'",
    "script-src 'unsafe-inline' 'unsafe-eval'",
    "style-src 'unsafe-inline'",
    `img-src ${images}`,
    'font-src data: blob:',
    'media-src data: blob:',
    "form-action 'none'",
    "base-uri 'none'",
  ].join('; ');

/** The longest address a page may speak in: what is longer is dropped unread. */
const SAID_LIMIT = 256 * 1024;

interface ServedPage {
  html: string;
  version: string;
  /** Takes what the page says; null for one that is not heard. */
  hear: ((said: string) => void) | null;
}

/**
 * The HTML pages whose scripts run, each at an address nobody can guess, from
 * memory. The address says nothing of the file, and only a page still served
 * answers: no request reads anything else. Each address is a site of its own,
 * so Chromium gives each page its own process, which `PageGuard` ends when it floods Dash.
 *
 * A page that is heard speaks by asking for an image at its own address
 * (`SAID_PATH`), the one thing its policy lets it ask for. It can't post to the
 * window: the window would unpack a message of any size, and freeze on a large
 * one (`preload.ts`), where an address has a length to refuse it by.
 */
export class HtmlPages {
  private readonly pages = new Map<string, ServedPage>();

  /** Serve `html`, of the file version the window calls `version`, until `drop`; its address. */
  serve(
    html: string,
    version: string,
    hear: ((address: string, said: string) => void) | null = null,
  ): string {
    const id = randomUUID();
    const address = `${PAGE_SCHEME}://${id}/`;
    this.pages.set(id, { html, version, hear: hear && ((said) => hear(address, said)) });
    return address;
  }

  drop(address: string): void {
    this.pages.delete(new URL(address).host);
  }

  /** The file version of the page served at `address`, while it is. */
  versionAt(address: string): string | undefined {
    return this.pages.get(new URL(address).host)?.version;
  }

  /** The answer to a request for `url`; a page may give its own address a query. */
  respond(url: string): Response {
    const { host, pathname, searchParams } = new URL(url);
    const page = this.pages.get(host);
    if (page?.hear && pathname === SAID_PATH) {
      if (url.length <= SAID_LIMIT) page.hear(searchParams.get('said') ?? '');
      return new Response(null, { status: 204 });
    }
    if (!page || pathname !== '/') return new Response(null, { status: 404 });
    return new Response(page.html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': policyOf(
          page.hear ? `data: blob: ${PAGE_SCHEME}://${host}${SAID_PATH}` : 'data: blob:',
        ),
        'x-dns-prefetch-control': 'off',
        'cache-control': 'no-store',
      },
    });
  }
}

export const htmlPages = new HtmlPages();

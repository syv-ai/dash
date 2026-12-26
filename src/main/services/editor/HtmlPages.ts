import { randomUUID } from 'crypto';
import { PAGE_SCHEME } from '@shared/htmlPages';

/**
 * What a page whose scripts run may do: its own inline scripts and styles, and
 * what is in the document itself. `eval` adds nothing to an inline script, and
 * template libraries need it. Sent as a header, so nothing in the page comes
 * before it. A policy doesn't cover WebRTC or name lookups: `pageLimits.ts` does.
 */
const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'font-src data: blob:',
  'media-src data: blob:',
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/**
 * The HTML pages whose scripts run, each at an address nobody can guess, from
 * memory. The address says nothing of the file, and only a page still served
 * answers: no request reads anything else. Each address is a site of its own,
 * so Chromium gives each page its own process, which `PageGuard` ends when it floods Dash.
 */
export class HtmlPages {
  private readonly pages = new Map<string, { html: string; version: string }>();

  /** Serve `html`, of the file version the window calls `version`, until `drop`; its address. */
  serve(html: string, version: string): string {
    const id = randomUUID();
    this.pages.set(id, { html, version });
    return `${PAGE_SCHEME}://${id}/`;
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
    const { host, pathname } = new URL(url);
    const page = pathname === '/' ? this.pages.get(host) : undefined;
    if (!page) return new Response(null, { status: 404 });
    return new Response(page.html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': PAGE_POLICY,
        'x-dns-prefetch-control': 'off',
        'cache-control': 'no-store',
      },
    });
  }
}

export const htmlPages = new HtmlPages();

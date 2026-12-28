import { describe, expect, it } from 'vitest';
import { HtmlPages } from '../HtmlPages';

const status = (pages: HtmlPages, url: string) => pages.respond(url).status;

describe('a served page', () => {
  it('answers with its document, under a policy that lets nothing in from outside it', async () => {
    const pages = new HtmlPages();
    const answer = pages.respond(pages.serve('<script>go()</script>', 'a'));
    expect(await answer.text()).toBe('<script>go()</script>');
    const policy = answer.headers.get('content-security-policy')!;
    expect(policy).toContain("default-src 'none'");
    // Neither falls back to `default-src`: gone, a page could post a form out, or move its addresses.
    expect(policy).toContain("form-action 'none'");
    expect(policy).toContain("base-uri 'none'");
    // No source but the document itself: no host, no `*`, no scheme that reads one.
    const sources = policy.split('; ').flatMap((directive) => directive.split(' ').slice(1));
    expect(new Set(sources)).toEqual(
      new Set(["'none'", "'unsafe-inline'", "'unsafe-eval'", 'data:', 'blob:']),
    );
  });

  it('is heard at its own address, where it was served to be', async () => {
    const pages = new HtmlPages();
    const heard: string[][] = [];
    const address = pages.serve('<p>hi</p>', 'a', (...said) => heard.push(said));
    const policy = pages.respond(address).headers.get('content-security-policy');
    expect(policy).toContain(`img-src data: blob: ${address}said;`);
    expect(status(pages, `${address}said?said=${encodeURIComponent('{"a":"å&b"}')}`)).toBe(204);
    expect(status(pages, `${address}said?said=${'x'.repeat(300_000)}`)).toBe(204);
    expect(heard).toEqual([[address, '{"a":"å&b"}']]);
    expect(status(pages, `${pages.serve('<p>hi</p>', 'b')}said?said=x`)).toBe(404);
  });

  it('answers again at its own address, with a query too', () => {
    const pages = new HtmlPages();
    const address = pages.serve('<p>hi</p>', 'a');
    expect(status(pages, address)).toBe(200);
    expect(status(pages, `${address}?tab=2`)).toBe(200);
  });

  it('is at no other address: unknown, below its own, or once dropped', () => {
    const pages = new HtmlPages();
    const address = pages.serve('<p>hi</p>', 'a');
    const other = pages.serve('<p>there</p>', 'b');
    expect(status(pages, 'dash-page://nobody/')).toBe(404);
    expect(status(pages, `${address}etc/hosts`)).toBe(404);
    pages.drop(address);
    expect(status(pages, address)).toBe(404);
    expect(status(pages, other)).toBe(200);
    expect([pages.versionAt(address), pages.versionAt(other)]).toEqual([undefined, 'b']);
  });
});

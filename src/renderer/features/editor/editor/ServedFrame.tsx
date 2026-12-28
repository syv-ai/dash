import { useState, type ComponentProps } from 'react';
import { useWatch } from '@renderer/platform';
import { pageId, servedPages, useServedPages, type Page } from './servedPages';

/**
 * A page with its scripts on: untrusted code, in a frame main serves at an
 * address of its own (`HtmlPages`), so in a process of its own: a page that
 * loops stops nothing else, and ends with its frame; one that floods Dash is
 * ended by main (`PageGuard`). The sandbox leaves it an opaque origin (no Dash,
 * no storage) and no popups: main can't tell a click on a link from a script's
 * `window.open`, whose address would carry data out, so its links open nothing.
 * It can't take the focus before the person clicks into it (`window.ts`).
 *
 * Nothing shows until its first `page` is served, and the last stays until the next is.
 */
export function ServedFrame({
  page,
  title,
  ...props
}: { page: Page | null; title: string } & Omit<
  ComponentProps<'iframe'>,
  'src' | 'srcDoc' | 'sandbox' | 'allow'
>) {
  useWatch(servedPages, page);
  const address = useServedPages((s) => page && s.addresses.get(pageId(page)));
  const [shown, setShown] = useState(address);
  if (address && address !== shown) setShown(address);
  if (!shown) return null;
  return <iframe title={title} {...props} src={shown} sandbox="allow-scripts" />;
}

import { useState } from 'react';
import { useSettled, useWatch } from '@renderer/platform';
import { pageId, servedPages, useServedPages } from './servedPages';

/** How long the text holds still before the page loads again: past a pause in typing. */
const PAGE_SETTLE_MS = 800;

/**
 * An HTML file's page with its scripts on: untrusted code, in a frame main
 * serves at an address of its own (`HtmlPages`), so in a process of its own: a
 * page that loops stops nothing else, and ends with its frame; one that floods
 * Dash is ended by main (`PageGuard`). The sandbox
 * leaves it an opaque origin (no Dash, no storage) and no popups: main can't
 * tell a click on a link from a script's `window.open`, whose address would
 * carry data out, so its links open nothing. It can't take the focus before the
 * person clicks into it (`window.ts`).
 *
 * `version` names the file version the page is of (`htmlScripts`). `html` is null while its images are read, or it would load twice.
 */
export function RunningFrame({ version, html }: { version: string; html: string | null }) {
  const settled = useSettled(html, PAGE_SETTLE_MS);
  const page = settled === null ? null : { version, html: settled };
  useWatch(servedPages, page);
  const address = useServedPages((s) => page && s.addresses.get(pageId(page)));
  // The last page stays until the next is served, rather than a flash of none.
  const [shown, setShown] = useState(address);
  if (address && address !== shown) setShown(address);
  return (
    <div className="h-full w-full bg-white">
      {shown && (
        <iframe
          title="HTML preview"
          src={shown}
          sandbox="allow-scripts"
          className="h-full w-full border-0"
        />
      )}
    </div>
  );
}

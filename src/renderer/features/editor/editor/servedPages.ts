import { create } from 'zustand';
import { createWatch, ipc, request } from '@renderer/platform';

/** An HTML document to serve, and what it is of: a file version, a widget. */
export interface Page {
  version: string;
  html: string;
  /** What it says comes as `editor:pageSaid`. */
  isHeard?: boolean;
}

export const pageId = ({ version, html }: Page) => JSON.stringify([version, html]);

/** The address main serves each held page at, by its `pageId`. */
export const useServedPages = create<{ addresses: ReadonlyMap<string, string> }>(() => ({
  addresses: new Map(),
}));

const put = (change: (addresses: Map<string, string>) => void) =>
  useServedPages.setState((s) => {
    const addresses = new Map(s.addresses);
    change(addresses);
    return { addresses };
  });

/** Has main serve an HTML document while a frame holds it (`HtmlPages`). */
export const servedPages = createWatch<Page>({
  key: pageId,
  start: async (page) => {
    const { address } = await request('editor:servePage', page);
    put((addresses) => addresses.set(pageId(page), address));
    return () => {
      put((addresses) => addresses.delete(pageId(page)));
      ipc().send('editor:dropPage', { address });
    };
  },
});

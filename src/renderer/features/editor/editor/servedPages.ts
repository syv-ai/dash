import { create } from 'zustand';
import { createWatch, ipc, request } from '@renderer/platform';

/** The address main serves each held document at, by the document. */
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
export const servedPages = createWatch<string>({
  key: (html) => html,
  start: async (html) => {
    const { address } = await request('editor:servePage', { html });
    put((addresses) => addresses.set(html, address));
    return () => {
      put((addresses) => addresses.delete(html));
      ipc().send('editor:dropPage', { address });
    };
  },
});

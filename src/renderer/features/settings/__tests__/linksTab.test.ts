import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { tags } from '@renderer/ui/__tests__/helpers/markup';
import { renderToStaticMarkup } from 'react-dom/server';
import { BUILTIN_APPS, NO_LINK_SETTINGS, type LinkSettings } from '@shared/links';

/* Settings › Links: the link types the person added, and what opens without
 * asking, each removable; Dash's own app links are fixed (D167). */

// Server rendering reads a store's initial state: read the settings as they stand.
let settings: { links: LinkSettings; setLinks: () => void };
vi.mock('@renderer/state/settings', () => ({
  useSettings: <T>(select: (s: typeof settings) => T) => select(settings),
}));
const { LinksTab } = await import('../LinksTab');

const tab = (links: LinkSettings) => {
  settings = { links, setLinks: vi.fn() };
  return React.createElement(LinksTab);
};
/** The names of the tab's buttons. */
const buttons = (links: LinkSettings) =>
  tags(tab(links))
    .filter((t) => t.name === 'button')
    .map((t) => t.attrs['aria-label'] ?? '');

describe('Settings › Links', () => {
  it('lists each added link type with a remove, and never a built-in', () => {
    const links: LinkSettings = {
      schemes: ['dash-smoke', 'acme'],
      alwaysOpenSchemes: ['slack'],
      alwaysOpenFileTypes: [],
    };
    const html = renderToStaticMarkup(tab(links));
    expect(html).toContain('dash-smoke:');
    expect(buttons(links)).toEqual(expect.arrayContaining(['Remove dash-smoke:', 'Remove acme:']));
    expect(buttons(links).filter((b) => b.startsWith('Remove'))).toHaveLength(2);
  });

  it('lists what opens without asking, schemes and file types, each removable', () => {
    const links: LinkSettings = {
      schemes: ['dash-smoke'],
      alwaysOpenSchemes: ['slack', 'dash-smoke'],
      alwaysOpenFileTypes: ['pdf'],
    };
    const html = renderToStaticMarkup(tab(links));
    expect(html).toContain('slack: links');
    expect(html).toContain('dash-smoke: links');
    expect(html).toContain('.pdf files');
    expect(buttons(links)).toEqual(
      expect.arrayContaining([
        'Ask again about slack: links',
        'Ask again about dash-smoke: links',
        'Ask again about .pdf files',
      ]),
    );
  });

  it('says how to fill an empty list', () => {
    const html = renderToStaticMarkup(tab(NO_LINK_SETTINGS));
    expect(html).toContain('Nothing yet. Tick &quot;Don&#x27;t ask again&quot; when Dash asks.');
    expect(buttons(NO_LINK_SETTINGS).filter((b) => b.startsWith('Remove'))).toEqual([]);
  });

  it('names every app Dash knows links to, and the links that never open', () => {
    const html = renderToStaticMarkup(tab(NO_LINK_SETTINGS));
    for (const { app } of BUILTIN_APPS) expect(html).toContain(app);
    expect(html).toContain('unless you&#x27;ve ticked &quot;Don&#x27;t ask again&quot;');
    expect(html).toContain('Script, network-share and Windows system links never open');
  });

  it('names the field by its label, so its refusal reads as its description', () => {
    const all = tags(tab(NO_LINK_SETTINGS));
    const input = all.find((t) => t.name === 'input');
    const label = all.find((t) => t.name === 'label' && t.attrs.for === input?.attrs.id);
    expect(input?.attrs.id).toBeTruthy();
    expect(input?.attrs).not.toHaveProperty('aria-label');
    expect(label?.classes.has('type-label')).toBe(true);
    expect(renderToStaticMarkup(tab(NO_LINK_SETTINGS))).toContain('>Add a link type<');
  });
});

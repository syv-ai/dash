import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import '../PerformanceTab';

/* Settings → Performance: the command priority row, on macOS alone. */

afterEach(() => vi.unstubAllGlobals());

/** The tab as a fresh window on `platform` draws it: the OS is read once, at import. */
const tabOn = async (platform: string) => {
  vi.resetModules();
  vi.stubGlobal('navigator', { platform });
  const { PerformanceTab } = await import('../PerformanceTab');
  return renderToStaticMarkup(React.createElement(PerformanceTab, { landing: undefined }));
};

describe('Settings → Performance', () => {
  it('offers the command priority on macOS', async () => {
    expect(await tabOn('MacIntel')).toContain('aria-label="Command priority"');
  });

  it.each(['Linux x86_64', 'Win32'])('leaves it out on %s, where it does nothing', async (name) => {
    const html = await tabOn(name);
    expect(html).toContain('aria-label="Sleep idle sessions"');
    expect(html).not.toContain('Command priority');
  });
});

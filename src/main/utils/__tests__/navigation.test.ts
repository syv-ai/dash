import { describe, expect, it } from 'vitest';
import { mayNavigate } from '../navigation';

describe('mayNavigate', () => {
  const app = 'http://localhost:3000/';

  it('keeps the window on the page it loaded', () => {
    const go = (url: string, from = app) =>
      mayNavigate({ url, isMainFrame: true, from, byWindow: true });
    expect(go('http://localhost:3000/#x')).toBe(true);
    expect(go('https://example.com/')).toBe(false);
    expect(go('file:///Users/me/dropped.html')).toBe(false);
    expect(go('dash-page://one/')).toBe(false);
    expect(go(app, '')).toBe(false);
  });

  it('lets a preview frame load its document and go nowhere else', () => {
    const go = (url: string) =>
      mayNavigate({ url, isMainFrame: false, from: 'about:srcdoc', byWindow: false });
    expect(go('about:srcdoc')).toBe(true);
    expect(go('about:blank')).toBe(true);
    expect(go('https://example.com/')).toBe(false);
    expect(go('dash-page://one/')).toBe(false);
    expect(go(app)).toBe(false);
  });

  it('lets the window give a frame a page, and the page load only itself again', () => {
    const go = (url: string, byWindow: boolean, from = 'dash-page://one/') =>
      mayNavigate({ url, isMainFrame: false, from, byWindow });
    expect(go('dash-page://one/', true, '')).toBe(true);
    expect(go('dash-page://two/', true)).toBe(true);
    expect(go('dash-page://one/?tab=2', false)).toBe(true);
    expect(go('dash-page://two/', false)).toBe(false);
    expect(go('https://example.com/', true)).toBe(false);
  });
});

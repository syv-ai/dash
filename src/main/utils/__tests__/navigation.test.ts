import { describe, expect, it } from 'vitest';
import { mayNavigate } from '../navigation';

describe('mayNavigate', () => {
  const app = 'http://localhost:3000/';

  it('keeps the window on the page it loaded', () => {
    expect(mayNavigate('http://localhost:3000/#x', true, app)).toBe(true);
    expect(mayNavigate('https://example.com/', true, app)).toBe(false);
    expect(mayNavigate('file:///Users/me/dropped.html', true, app)).toBe(false);
    expect(mayNavigate(app, true, '')).toBe(false);
  });

  it('lets a preview frame load its document and go nowhere else', () => {
    expect(mayNavigate('about:srcdoc', false, app)).toBe(true);
    expect(mayNavigate('about:blank', false, app)).toBe(true);
    expect(mayNavigate('https://example.com/', false, app)).toBe(false);
    expect(mayNavigate(app, false, app)).toBe(false);
  });
});

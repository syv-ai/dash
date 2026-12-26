// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmQueue } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import {
  askToRunScripts,
  forgetScripts,
  hasScripts,
  offerScripts,
  useMayRunScripts,
} from '../htmlScripts';

const track = vi.hoisted(() => vi.fn());
vi.mock('@renderer/platform', async (original) => ({
  ...(await original<typeof import('@renderer/platform')>()),
  track,
}));

describe('hasScripts', () => {
  it.each([
    '<script>go()</script>',
    '<body onload="go()">',
    '<button class="b" ONCLICK=go()>x</button>',
    '<a href=" javascript:go()">x</a>',
  ])('finds what runs: %s', (html) => expect(hasScripts(html)).toBe(true));

  it.each([
    '<h1>Report</h1><style>p { color: red }</style>',
    '<p>Write &lt;script> or onclick= to run code, or a javascript: link</p>',
    '<!-- <script>go()</script> -->',
    '<p title="turn onclick=on">x</p>',
  ])('leaves what does not: %s', (html) => expect(hasScripts(html)).toBe(false));
});

describe('whether a file may run its scripts', () => {
  const FILE = '/wt/report.html';
  const PAGE = '<script>go()</script>';

  afterEach(() => {
    confirmQueue.pending()?.close();
    forgetScripts();
    useSettings.getState().setRunHtmlScripts(false);
    track.mockClear();
  });

  const mayRun = (file: string) => renderHook(() => useMayRunScripts(file)).result.current;
  const answer = (given: { confirmed: boolean; checked: boolean }) =>
    act(async () => {
      const asked = confirmQueue.pending()!;
      asked.settle(given);
      asked.close();
    });

  it('is no until the person says so, for that file alone', async () => {
    expect(mayRun(FILE)).toBe(false);
    void askToRunScripts(FILE);
    expect(confirmQueue.pending()!.title).toContain('report.html');
    await answer({ confirmed: true, checked: false });
    expect(mayRun(FILE)).toBe(true);
    expect(mayRun('/wt/other.html')).toBe(false);
    expect(useSettings.getState().runHtmlScripts).toBe(false);
  });

  it('is yes for every file once they are always to run, and no again once that is off', async () => {
    void askToRunScripts(FILE);
    await answer({ confirmed: true, checked: true });
    expect([mayRun(FILE), mayRun('/wt/other.html')]).toEqual([true, true]);
    act(() => useSettings.getState().setRunHtmlScripts(false));
    expect(mayRun(FILE)).toBe(false);
  });

  it('stays no after Not now, the box ticked or not', async () => {
    void askToRunScripts(FILE);
    await answer({ confirmed: false, checked: true });
    expect(mayRun(FILE)).toBe(false);
  });

  it('is offered once per file, and only where scripts would be off', async () => {
    offerScripts(FILE, '<p>plain</p>');
    expect(confirmQueue.pending()).toBeNull();
    offerScripts(FILE, PAGE);
    await answer({ confirmed: false, checked: false });
    offerScripts(FILE, PAGE);
    expect(confirmQueue.pending()).toBeNull();
    act(() => useSettings.getState().setRunHtmlScripts(true));
    offerScripts('/wt/other.html', PAGE);
    expect(confirmQueue.pending()).toBeNull();
  });

  it('counts the answer, never the file', async () => {
    for (const [confirmed, checked] of [
      [true, false],
      [true, true],
      [false, false],
    ] as const) {
      void askToRunScripts(FILE);
      await answer({ confirmed, checked });
    }
    expect(track.mock.calls).toEqual(
      ['file', 'always', 'not_now'].map((given) => ['html_scripts_answered', { answer: given }]),
    );
  });
});

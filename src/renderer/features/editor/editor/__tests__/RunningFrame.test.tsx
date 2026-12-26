// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { RunningFrame } from '../RunningFrame';

/** What main was asked to serve, each page `dash-page://<its place>/`, and to drop. */
let served: string[];
let versions: string[];
let dropped: string[];
/** Main's answers still held back, when a test holds them. */
let held: Array<() => void> | null;

beforeEach(() => {
  vi.useFakeTimers();
  served = [];
  versions = [];
  dropped = [];
  held = null;
  window.electronAPI = makeElectronApiMock({
    'editor:servePage': ({ html, version }: { html: string; version: string }) => {
      versions.push(version);
      const address = `dash-page://${served.push(html)}/`;
      return new Promise((done) => {
        const answer = () => done({ success: true, data: { address } });
        if (held) held.push(answer);
        else answer();
      });
    },
    'editor:dropPage': ({ address }: { address: string }) => void dropped.push(address),
  }) as unknown as typeof window.electronAPI;
});
afterEach(() => vi.useRealTimers());

const shows = () => screen.queryByTitle('HTML preview')?.getAttribute('src') ?? null;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

it('loads a page again once its text has settled, not at each key', async () => {
  const { rerender, unmount } = render(<RunningFrame version="v" html="a" />);
  await pass(0);
  expect(shows()).toBe('dash-page://1/');
  for (const html of ['ab', 'abc', 'abcd']) {
    rerender(<RunningFrame version="v" html={html} />);
    await pass(200);
  }
  expect(served).toEqual(['a']);
  await pass(1_000);
  expect(served).toEqual(['a', 'abcd']);
  expect(shows()).toBe('dash-page://2/');
  await pass(0);
  expect(dropped).toEqual(['dash-page://1/']);
  unmount();
  await pass(0);
});

it('ends the page with the frame', async () => {
  const { unmount } = render(<RunningFrame version="v" html="a" />);
  await pass(0);
  unmount();
  await pass(0);
  expect(dropped).toEqual(['dash-page://1/']);
});

it('ends a page main served after the frame had gone', async () => {
  held = [];
  const { unmount } = render(<RunningFrame version="v" html="a" />);
  unmount();
  held.forEach((answer) => answer());
  await pass(0);
  expect(dropped).toEqual(['dash-page://1/']);
});

it('serves two files with one text each on its own, under its own name', async () => {
  const { container, unmount } = render(
    <>
      <RunningFrame version="mine" html="same" />
      <RunningFrame version="theirs" html="same" />
    </>,
  );
  await pass(0);
  const shown = [...container.querySelectorAll('iframe')].map((frame) => frame.getAttribute('src'));
  expect(shown).toEqual(['dash-page://1/', 'dash-page://2/']);
  expect(versions).toEqual(['mine', 'theirs']);
  unmount();
  await pass(0);
});

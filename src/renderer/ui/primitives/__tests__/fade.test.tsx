// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { EasedHeight, Fade } from '../fade';

/** The animations that run, by what they are on; `end` ends them all. */
let running: { to: Keyframe; finish: () => void }[] = [];
const end = () =>
  act(async () => {
    running.splice(0).forEach(({ finish }) => finish());
    await Promise.resolve();
  });
let reduced = false;

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

beforeEach(() => {
  running = [];
  reduced = false;
  vi.spyOn(window, 'matchMedia').mockImplementation(
    () => ({ matches: reduced }) as unknown as MediaQueryList,
  );
  // Nothing is laid out here, which would leave a still no place to stand in.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
  Element.prototype.animate = function (frames: Keyframe[]) {
    const finished = new Promise<void>((finish) => {
      running.push({ to: frames.at(-1)!, finish });
    });
    return { finished, cancel: () => {}, playState: 'running' } as unknown as Animation;
  } as unknown as typeof Element.prototype.animate;
});

const place = (what: 'box' | 'panel' | null) => (
  <EasedHeight>
    {what && (
      <Fade key={what}>
        <input id={what} aria-label={what} data-takes-keys="" />
      </Fade>
    )}
  </EasedHeight>
);
const fades = () => running.map(({ to }) => (to.opacity ? 'in' : 'out'));
const inputs = () => [...document.querySelectorAll('input')];

it('shows what it opens with at once, and fades in what comes later', () => {
  const { rerender } = render(place('box'));
  expect(fades()).toEqual([]);
  rerender(place('panel'));
  expect(fades()[0]).toBe('in');
});

it('fades out a still of what left, which no key, script or screen reader finds', async () => {
  const { rerender } = render(place('box'));
  rerender(place('panel'));
  await act(async () => {});
  expect(inputs()).toHaveLength(2);
  expect(screen.getAllByRole('textbox').map((el) => el.id)).toEqual(['panel']);
  expect(document.querySelectorAll('[data-takes-keys]')).toHaveLength(1);
  expect(inputs().at(-1)!.closest('[inert]')).not.toBeNull();
  expect(fades()).toEqual(['in', 'out']);
  await end();
  expect(inputs().map((el) => el.id)).toEqual(['panel']);
});

it('leaves nothing behind where its place went with it', async () => {
  const { unmount } = render(place('box'));
  unmount();
  await act(async () => {});
  expect(inputs()).toEqual([]);
  expect(running).toEqual([]);
});

it('comes and goes at once under reduced motion', async () => {
  reduced = true;
  const { rerender } = render(place('box'));
  rerender(place('panel'));
  await act(async () => {});
  expect(inputs()).toHaveLength(1);
  expect(running).toEqual([]);
});

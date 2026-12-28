// @vitest-environment happy-dom
import { act, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Fade } from '@renderer/ui/primitives';
import {
  CHOSEN,
  CONVERSATION_DOCK,
  focusDock,
  focusRunning,
  focusSearch,
  focusTab,
  PANEL_SEARCH,
  PANEL_TABS,
  RUNNING,
  TAKES_KEYS,
  takesKeys,
} from '../dockFocus';

/* Where the keyboard goes in the dock, also while what stood there before still fades out. */

beforeEach(() => {
  // Nothing is laid out here, which would leave a still no place to stand in.
  Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
    configurable: true,
    get(this: HTMLElement) {
      return this.parentElement;
    },
  });
  Element.prototype.animate = vi.fn(
    () => ({ finished: new Promise(() => {}), cancel: () => {} }) as unknown as Animation,
  );
});

const dock = () => screen.getByTestId('dock');
const focused = () => document.activeElement?.textContent;

/** Shows `first`, then `next` in its place, with a still of the first over it. */
async function swapped(first: React.ReactNode, next: React.ReactNode) {
  const at = (key: string, children: React.ReactNode) => (
    <div {...CONVERSATION_DOCK} data-testid="dock">
      <Fade key={key}>{children}</Fade>
    </div>
  );
  const { rerender } = render(at('first', first));
  rerender(at('next', next));
  await act(async () => {});
  expect(dock().lastElementChild!.matches('[inert]')).toBe(true);
}

const answers = (chosen: string) => (
  <div {...TAKES_KEYS}>
    {['Yes', 'No'].map((name) => (
      <button key={name} {...(name === chosen && CHOSEN)}>
        {name}
      </button>
    ))}
  </div>
);

it('goes to the answer that is chosen, not to the box that fades out', async () => {
  await swapped(<textarea {...TAKES_KEYS} />, answers('No'));
  expect(focusDock(dock())).toBe(true);
  expect(focused()).toBe('No');
  expect(takesKeys(document.activeElement)).toBe(true);
});

it('goes to a first control where nothing is marked, though what fades out was', async () => {
  await swapped(answers('No'), <button>Restart it now</button>);
  expect(focusDock(dock())).toBe(true);
  expect(focused()).toBe('Restart it now');
  expect(takesKeys(document.activeElement)).toBe(false);
});

it('waits where only what fades out has a control', async () => {
  await swapped(answers('No'), <p>Connecting</p>);
  expect(focusDock(dock())).toBe(false);
});

it('goes to the search, the tab that shows or the one asked for, where a panel has them', () => {
  render(
    <section>
      <div {...PANEL_TABS}>
        <button aria-checked="false">All</button>
        <button aria-checked="true">Mine</button>
      </div>
      <input {...PANEL_SEARCH} aria-label="Search" />
      {answers('Yes')}
    </section>,
  );
  const within = screen.getByText('Yes');
  expect(focusSearch(within)).toBe(true);
  expect(document.activeElement).toBe(screen.getByLabelText('Search'));
  expect(focusTab(within)).toBe(true);
  expect(focused()).toBe('Mine');
  expect(focusTab(within, 0)).toBe(true);
  expect(focused()).toBe('All');
});

it('goes nowhere for a search or a tab in a panel without', () => {
  render(<section>{answers('Yes')}</section>);
  expect([focusSearch, focusTab].map((to) => to(screen.getByText('Yes')))).toEqual([false, false]);
});

it('goes from the box to the first of what runs under it', () => {
  render(
    <div {...CONVERSATION_DOCK}>
      <textarea />
      <ul {...RUNNING}>
        <li data-key="a" tabIndex={-1}>
          Tests
        </li>
      </ul>
    </div>,
  );
  expect(focusRunning(screen.getByRole('textbox'))).toBe(true);
  expect(focused()).toBe('Tests');
});

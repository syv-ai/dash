// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

let finish: () => void;
const pressInPane = vi.hoisted(() => vi.fn());
pressInPane.mockImplementation(
  () => new Promise<boolean>((resolve) => (finish = () => resolve(true))),
);
vi.mock('../dockStore', () => ({ pressInPane }));

const { ModPane } = await import('../ModPane');

const LINES = ['login [ Run ]', 'session [ Run ]', '[ Run all ]', 'close panel'];

it('presses the button meant of two alike, on the pane as it shows, one at a time', async () => {
  render(<ModPane taskId="t1" lines={LINES} />);
  screen.getByText('session [ Run ]');
  const second = screen.getByRole('button', { name: /^Run\s*session$/ });
  fireEvent.click(second);
  fireEvent.click(second);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(pressInPane.mock.calls).toEqual([['t1', LINES, 1]]);
  await act(async () => finish());
  fireEvent.click(screen.getByRole('button', { name: 'Run all' }));
  await act(async () => finish());
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(pressInPane.mock.calls.slice(1)).toEqual([
    ['t1', LINES, 2],
    ['t1', LINES, 3],
  ]);
});

// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const pressInPane = vi.hoisted(() =>
  vi.fn((_taskId: string, _button: object) => Promise.resolve(true)),
);
vi.mock('../dockStore', () => ({ pressInPane }));

const { ModPane } = await import('../ModPane');

it('has what the mod says word for word, and presses the button meant of two alike', () => {
  render(<ModPane taskId="t1" lines={['Tests: 2 failed', '[ Run ] [ Run ]', 'close panel']} />);
  screen.getByText('Tests: 2 failed');
  screen.getByText('[ Run ] [ Run ]');
  fireEvent.click(screen.getAllByRole('button', { name: 'Run' })[1]!);
  expect(pressInPane).toHaveBeenLastCalledWith(
    't1',
    expect.objectContaining({ label: 'Run', nth: 1 }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(pressInPane).toHaveBeenLastCalledWith(
    't1',
    expect.objectContaining({ label: 'close panel', nth: 0 }),
  );
});

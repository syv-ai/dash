// @vitest-environment happy-dom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Select } from '../select';

const OPTIONS = ['One', 'Two', 'Three'].map((label) => ({ value: label, label }));

it.each([
  ['its own', {}],
  ['inherited', { inherited: true }],
  ['one whose pick is told again', { tellsRepick: true }],
])('opened by key, starts on the current value: %s', async (_, props) => {
  const picked = vi.fn();
  render(
    <Select aria-label="Number" value="Two" options={OPTIONS} onValueChange={picked} {...props} />,
  );
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Two'));
  const current = screen.getAllByRole('option', { selected: true });
  expect(current.map((row) => row.textContent)).toEqual(['Two']);

  // From there the keys move on, and are not taken back to it.
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  await waitFor(() => expect(document.activeElement?.textContent).toBe('Three'));
  fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
  expect(picked).toHaveBeenCalledWith('Three');
});

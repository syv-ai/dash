// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '../dropdown-menu';

it('ticks the radio row that holds, and closes on a pick of another', () => {
  const picked = vi.fn();
  render(
    <DropdownMenu defaultOpen>
      <DropdownMenuTrigger>State</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value="open" onValueChange={picked}>
          <DropdownMenuRadioItem value="open">Open</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="closed">Closed</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  const [open, closed] = screen.getAllByRole('menuitemradio');
  expect([open, closed].map((row) => row!.querySelector('svg') !== null)).toEqual([true, false]);
  fireEvent.click(closed!);
  expect(picked).toHaveBeenCalledWith('closed');
  expect(screen.queryAllByRole('menuitemradio')).toEqual([]);
});

it('opened by key, starts on the radio row that holds; opened by pointer, on none', async () => {
  render(
    <DropdownMenu>
      <DropdownMenuTrigger>Page</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value="9">
          {['1', '9', '12'].map((page) => (
            <DropdownMenuRadioItem key={page} value={page}>
              {page}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>,
  );
  const trigger = screen.getByText('Page');
  await act(async () => void fireEvent.keyDown(trigger, { key: 'Enter' }));
  expect(document.activeElement?.textContent).toBe('9');
  await act(async () => void fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
  await act(async () => void fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false }));
  expect(document.activeElement?.getAttribute('role')).toBe('menu');
});

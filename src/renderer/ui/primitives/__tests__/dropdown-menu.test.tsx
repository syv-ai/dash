// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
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

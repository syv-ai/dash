// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IssuePager } from '../IssuePager';

const turn = vi.fn<(page: number) => void>();
beforeEach(() => turn.mockClear());

const pager = (page: number) =>
  render(<IssuePager many="issues" page={page} pages={3} onTurn={turn} />);
const button = (name: string) => screen.getByRole('button', { name });

describe('IssuePager', () => {
  it('turns to the page before and the one after', () => {
    pager(2);
    fireEvent.click(button('Previous page'));
    fireEvent.click(button('Next page'));
    expect(turn.mock.calls).toEqual([[1], [3]]);
  });

  it('turns no further than either end', () => {
    const { rerender } = pager(1);
    fireEvent.click(button('Previous page'));
    rerender(<IssuePager many="issues" page={3} pages={3} onTurn={turn} />);
    fireEvent.click(button('Next page'));
    expect(turn).not.toHaveBeenCalled();
  });

  it('opens a menu of the pages from the one that shows', () => {
    pager(2);
    fireEvent.keyDown(button('Page 2 of 3'), { key: 'Enter' });
    const pages = screen.getAllByRole('menuitemradio');
    expect(pages.map((p) => p.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    fireEvent.click(pages[2]!);
    expect(turn).toHaveBeenCalledWith(3);
  });
});

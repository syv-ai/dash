// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@renderer/ui/primitives';
import { PickList } from '../PickList';

const OPTIONS = [
  { value: 'l:bug', label: 'bug' },
  { value: 'l:ui', label: 'ui' },
  { value: 'l:good first issue', label: 'good first issue' },
];

const picked = vi.fn<(value: string[]) => void>();

beforeEach(() => {
  picked.mockClear();
  // cmdk scrolls its active row into view, which happy-dom has no layout for.
  Element.prototype.scrollIntoView = () => {};
});

function List({
  start = [],
  ...props
}: { start?: string[] } & Partial<React.ComponentProps<typeof PickList>>) {
  const [value, setValue] = useState(start);
  return (
    <PickList
      label="Labels"
      placeholder="Search labels"
      options={OPTIONS}
      {...props}
      value={value}
      onValueChange={(next) => {
        picked(next);
        setValue(next);
      }}
    >
      <Button>Open</Button>
    </PickList>
  );
}

const open = () => fireEvent.click(screen.getByText('Open'));
const rows = () => screen.queryAllByRole('option').map((row) => row.textContent);
const row = (name: string) => screen.getByRole('option', { name });
const search = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText('Search labels'), { target: { value: text } });

describe('PickList', () => {
  it('picks and unpicks several, staying open', () => {
    render(<List multiple start={['l:ui']} />);
    open();
    expect(row('ui').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(row('bug'));
    expect(picked).toHaveBeenLastCalledWith(['l:ui', 'l:bug']);
    fireEvent.click(row('ui'));
    expect(picked).toHaveBeenLastCalledWith(['l:bug']);
    expect(rows()).toHaveLength(3);
  });

  it('closes on its one pick, which replaces the one before', () => {
    render(<List start={['l:ui']} />);
    open();
    fireEvent.click(row('bug'));
    expect(picked).toHaveBeenLastCalledWith(['l:bug']);
    expect(rows()).toEqual([]);
  });

  it('searches what the rows say, not their values, and says when none does', () => {
    render(<List />);
    open();
    search('ISSUE');
    expect(rows()).toEqual(['good first issue']);
    search('l:');
    expect(rows()).toEqual([]);
    expect(screen.getByText('Nothing found')).toBeTruthy();
  });

  it("doesn't say a search found nothing while options are still read, or couldn't be", () => {
    const { rerender } = render(<List loading />);
    open();
    search('ana');
    expect(screen.queryByText('Nothing found')).toBeNull();
    expect(screen.getByText('Loading…')).toBeTruthy();
    rerender(<List error="offline" />);
    expect(screen.queryByText('Nothing found')).toBeNull();
    expect(screen.getByText('offline')).toBeTruthy();
  });
});

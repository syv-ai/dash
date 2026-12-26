// @vitest-environment happy-dom
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ViewTabs, type ViewTabsOption } from '../ViewTabs';

// happy-dom lays nothing out: the row's room and its measuring copies' widths,
// widest first, are the test's.
const COPIES_PX = [300, 250, 200, 150];
let roomPx = 0;

type View = 'files' | 'history';
const icon = (name: string) => <svg data-testid={`icon-${name}`} />;
const OPTIONS: ViewTabsOption<View>[] = [
  { value: 'files', label: 'Files', count: 3, icon: icon('files') },
  { value: 'history', label: 'History', icon: icon('history') },
];

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => roomPx);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as never);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const row = this.parentElement?.getAttribute('aria-hidden')
      ? [...this.parentElement.children].indexOf(this)
      : 0;
    return { width: COPIES_PX[row] } as DOMRect;
  });
});
afterEach(() => vi.restoreAllMocks());

const show = (px: number, options = OPTIONS) => {
  roomPx = px;
  const onMinWidth = vi.fn();
  render(
    <ViewTabs
      variant="folder"
      value="files"
      options={options}
      onChange={() => {}}
      onMinWidth={onMinWidth}
    />,
  );
  const tabs = screen.getAllByRole('tab');
  return { tabs, onMinWidth };
};
const icons = (tabs: HTMLElement[]) => tabs.map((tab) => tab.querySelector('svg') !== null);

describe('ViewTabs, narrowed', () => {
  it('shows names while they fit', () => {
    expect(icons(show(250).tabs)).toEqual([false, false]);
  });

  it.each([200, 150])('at %i px is icons, the open tab too, each still named', (px) => {
    const { tabs } = show(px);
    expect(icons(tabs)).toEqual([true, true]);
    expect(screen.getByRole('tab', { name: /^Files\s*3$/ })).toBe(tabs[0]);
    expect(screen.getByRole('tab', { name: 'History' })).toBe(tabs[1]);
  });

  it('reports the icons as its least width, with a pixel to spare', () => {
    expect(show(300).onMinWidth).toHaveBeenLastCalledWith(151);
  });

  it('keeps its names, at any width, where an option has no icon', () => {
    const { tabs, onMinWidth } = show(
      100,
      OPTIONS.map(({ icon: _, ...option }) => option),
    );
    expect(icons(tabs)).toEqual([false, false]);
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      expect.stringContaining('Files'),
      expect.stringContaining('History'),
    ]);
    expect(onMinWidth).toHaveBeenLastCalledWith(251);
  });
});

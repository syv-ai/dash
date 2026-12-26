import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { fitViewTabs, ViewTabs, type ViewTabsOption, type ViewTabsVariant } from '../ViewTabs';
import { byRole, tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what the strip says on first render. Clicks, keys, the
// indicator's slide, the double click and the wheel are checked over CDP
// (scripts/smoke/tabs.mjs).
type View = 'files' | 'history' | 'agent';
const OPTIONS: ViewTabsOption<View>[] = [
  { value: 'files', label: 'Files', count: 3 },
  { value: 'history', label: 'History' },
  { value: 'agent', label: 'Agent' },
];
const strip = (variant: ViewTabsVariant, value: View) =>
  createElement(ViewTabs<View>, {
    variant,
    value,
    options: OPTIONS,
    onChange: () => {},
    'aria-label': 'Task sidebar view',
  });
const tabsOf = (el: React.ReactElement) => tags(el).filter((t) => t.attrs.role === 'tab');

describe('ViewTabs', () => {
  for (const variant of ['folder', 'pill'] as const) {
    it(`${variant}: a tablist named by its aria-label, one tab per view, the selected one selected`, () => {
      const el = strip(variant, 'history');
      expect(byRole(el, 'tablist').attrs['aria-label']).toBe('Task sidebar view');
      // The measuring copies are not tabs.
      expect(tabsOf(el).map((t) => t.attrs['aria-selected'])).toEqual(['false', 'true', 'false']);
    });

    it(`${variant}: a tab is a div, so a close × can sit inside it`, () => {
      expect(tabsOf(strip(variant, 'files')).map((t) => t.name)).toEqual(['div', 'div', 'div']);
    });
  }

  it('selects none while the value names no view', () => {
    const el = strip('folder', 'gone' as View);
    expect(tabsOf(el).every((t) => t.attrs['aria-selected'] === 'false')).toBe(true);
  });

  it('shows the labels and, at full width, the counts', () => {
    const html = renderToStaticMarkup(strip('pill', 'files'));
    for (const text of ['Files', 'History', 'Agent', '>3<']) expect(html).toContain(text);
  });
});

describe('fitViewTabs', () => {
  // Natural widths, the corner inset included: names and counts, names, icons
  // and counts, icons.
  const needs = [371, 321, 230, 180];

  it('drops the counts, then takes icons with their counts, then icons alone', () => {
    const at = (px: number) => fitViewTabs(px, needs);
    expect([371, 370, 321, 320, 230, 229, 180, 100].map(at)).toEqual([
      'full',
      'uncounted',
      'uncounted',
      'iconsCounted',
      'iconsCounted',
      'icons',
      'icons',
      'icons',
    ]);
  });

  it('passes over icons with counts where they need more than the names alone', () => {
    expect(fitViewTabs(130, [160, 125, 140, 90])).toBe('uncounted');
    expect(fitViewTabs(120, [160, 125, 140, 90])).toBe('icons');
  });
});

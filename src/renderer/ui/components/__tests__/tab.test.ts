import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { Tabs } from '@renderer/ui/primitives';
import { Tab, type TabProps } from '../Tab';
import { find, root, tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what a strip of tabs says. A press, the keys, a middle click
// and the × are checked over CDP (scripts/smoke/tabs.mjs).
const strip = (value: string | null, ...tabs: ReactNode[]) =>
  createElement(Tabs, { value, onValueChange: () => {}, 'aria-label': 'Open files' }, ...tabs);
const tab = (props: Partial<TabProps> & { value: string }) =>
  createElement(Tab, { key: props.value, ...props }, props.value);

describe('Tab', () => {
  it("is a div tab in its strip's one tablist, selected by the strip's value", () => {
    const el = strip('b', tab({ value: 'a' }), tab({ value: 'b' }));
    expect(root(el)).toMatchObject({ name: 'div', attrs: { role: 'tablist' } });
    expect(root(el).attrs['aria-label']).toBe('Open files');
    const all = tags(el).filter((t) => t.attrs.role === 'tab');
    expect(all.map((t) => [t.name, t.attrs['aria-selected']])).toEqual([
      ['div', 'false'],
      ['div', 'true'],
    ]);
  });

  it('names no tab panel (views keep their own), has no id (a path is none) and is no button', () => {
    const t = find(strip('a', tab({ value: 'src/a b.ts' })), (x) => x.attrs.role === 'tab');
    expect(t.attrs).not.toHaveProperty('aria-controls');
    expect(t.attrs).not.toHaveProperty('id');
    expect(t.attrs).not.toHaveProperty('type');
  });

  it('selects none for a value no tab has', () => {
    const el = strip(null, tab({ value: 'a' }), tab({ value: 'b' }));
    const all = tags(el).filter((t) => t.attrs.role === 'tab');
    expect(all.every((t) => t.attrs['aria-selected'] === 'false')).toBe(true);
  });

  it('a measuring copy is not a tab', () => {
    const el = strip('a', tab({ value: 'a', measuring: true }));
    expect(tags(el).some((t) => t.attrs.role === 'tab')).toBe(false);
  });

  it("a closable tab closes with Delete; its × is the pointer's, out of the Tab order and the tree", () => {
    const el = strip('a', tab({ value: 'a', onClose: () => {}, closeLabel: 'Close a' }));
    expect(find(el, (t) => t.attrs.role === 'tab').attrs['aria-keyshortcuts']).toBe('Delete');
    const x = find(el, (t) => t.attrs['aria-label'] === 'Close a');
    expect(x).toMatchObject({ name: 'button', attrs: { tabindex: '-1', 'aria-hidden': 'true' } });
  });

  it('an unclosable tab names no shortcut', () => {
    const t = find(strip('a', tab({ value: 'a' })), (x) => x.attrs.role === 'tab');
    expect(t.attrs).not.toHaveProperty('aria-keyshortcuts');
  });
});

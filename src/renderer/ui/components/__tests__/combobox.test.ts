import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Combobox } from '../Combobox';
import { find, tags, type Tag } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: the closed picker, before anything is typed. Opening it,
// typing to filter, the keys, a pick and Esc (in a dialog too) are checked
// over CDP (scripts/smoke/combobox.mjs).
interface Issue {
  number: number;
  title: string;
}
const ISSUES: Issue[] = [
  { number: 12, title: 'Login fails' },
  { number: 7, title: 'Dark mode' },
];
const picker = (selected: Issue[] = []) =>
  createElement(Combobox<Issue>, {
    search: () => Promise.resolve(ISSUES),
    onError: () => {},
    value: selected,
    onValueChange: () => {},
    getKey: (i) => i.number,
    getLabel: (i) => `#${i.number}`,
    renderItem: (i) => i.title,
    placeholder: 'Search issues…',
    label: 'Issues',
  });

const svgIcon = (t: Tag, name: string) => t.name === 'svg' && t.classes.has(`lucide-${name}`);
const isChip = (t: Tag) => t.name === 'button' && t.attrs['aria-label']?.startsWith('Remove ');
const chips = (el: ReturnType<typeof picker>) => tags(el).filter(isChip);

describe('Combobox', () => {
  it('is a text field with the placeholder and the search icon', () => {
    const el = picker();
    expect(find(el, (t) => t.name === 'input').attrs).toMatchObject({
      type: 'text',
      placeholder: 'Search issues…',
    });
    expect(tags(el).some((t) => svgIcon(t, 'search'))).toBe(true);
    expect(tags(el).some((t) => svgIcon(t, 'loader-circle'))).toBe(false);
  });

  it('names its field by its label', () => {
    const el = picker();
    const input = find(el, (t) => t.name === 'input');
    const label = find(el, (t) => t.name === 'label');
    expect(label.attrs.for).toBe(input.attrs.id);
    expect(input.attrs['aria-labelledby']).toBe(label.attrs.id);
    expect(renderToStaticMarkup(el)).toMatch(/<label[^>]*>Issues<\/label>/);
  });

  it('lists nothing while closed', () => {
    const html = renderToStaticMarkup(picker());
    expect(html).not.toContain('Login fails');
    expect(html).not.toContain('No results');
  });

  it('shows each selected item as a chip, in order, that removes it', () => {
    const el = picker(ISSUES);
    expect(chips(el).map((c) => c.attrs.type)).toEqual(['button', 'button']);
    const html = renderToStaticMarkup(el);
    expect(html.indexOf('#12')).toBeGreaterThan(-1);
    expect(html.indexOf('#12')).toBeLessThan(html.indexOf('#7'));
    // Each chip ends in its ×.
    const all = tags(el);
    const after = all.flatMap((t, i) => (isChip(t) ? [all[i + 1]] : []));
    expect(after.map((t) => !!t && svgIcon(t, 'x'))).toEqual([true, true]);
  });

  it('shows no chips with nothing selected', () => {
    expect(chips(picker())).toEqual([]);
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { rowFocus } from '@renderer/ui/primitives';
import { find, root } from '@renderer/ui/__tests__/helpers/markup';
import { ListRow, type ListRowProps } from '../ListRow';

// The row's element: a <button>, or a <div> when it holds buttons, which
// takes no focus (a tree renders its own, TreeRow). Its keyboard focus is
// the row's wash, never Button's ring.
const row = (props: Partial<ListRowProps>) =>
  createElement(ListRow, { ...props, children: 'src/app.ts' } as ListRowProps);
const hasRowFocus = (classes: Set<string>) => rowFocus.split(' ').every((c) => classes.has(c));
const hasRing = (classes: Set<string>) => classes.has('focus-visible:outline-solid');

describe('ListRow', () => {
  it('as="div" is a div with no button attributes and no focus', () => {
    const div = root(row({ as: 'div' }));
    expect(div.name).toBe('div');
    for (const attr of ['type', 'disabled', 'aria-pressed', 'tabindex'])
      expect(div.attrs).not.toHaveProperty(attr);
  });

  it("by default is a button of type button, with the row's focus wash and no ring", () => {
    const button = root(row({}));
    expect(button).toMatchObject({ name: 'button', attrs: { type: 'button' } });
    expect(hasRowFocus(button.classes)).toBe(true);
    expect(hasRing(button.classes)).toBe(false);
  });

  it('with a labelButton is a div holding its label button, whose focus the row draws', () => {
    const element = row({ labelButton: { tooltip: 'Open port 3000' } });
    const div = root(element);
    expect(div.name).toBe('div');
    expect(hasRowFocus(div.classes)).toBe(true);
    const label = find(element, (t) => t.name === 'button');
    expect(label.attrs).toMatchObject({ type: 'button', 'data-row-label': '' });
    expect(hasRing(label.classes)).toBe(false);
  });

  it("with a second line, the label button holds it: a press on it is the label's", () => {
    const element = row({ labelButton: {}, description: 'line 3' });
    const html = renderToStaticMarkup(element);
    expect(root(element).name).toBe('div');
    expect(html).toMatch(/<button[^>]*>.*line 3.*<\/button>/);
  });

  it("a div row takes no press of its own: its label button's", () => {
    const go = () => {};
    // @ts-expect-error a press on a bare div row reaches no keyboard
    createElement(ListRow, { as: 'div', onClick: go, children: 'x' });
    // @ts-expect-error nor beside a label button
    createElement(ListRow, { labelButton: {}, onMouseDown: go, children: 'x' });
    // @ts-expect-error nor through a widget's prop: a tree renders its own row
    createElement(ListRow, { as: 'div', widgetPress: go, children: 'x' });
    createElement(ListRow, { onClick: go, children: 'x' });
  });
});

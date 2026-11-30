import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { focusRing } from '@renderer/ui/primitives';
import { find, root } from '@renderer/ui/__tests__/helpers/markup';
import { ListRow, type ListRowProps } from '../ListRow';

// The row's element (RowFrame): a <button>, or a <div> when it holds
// buttons, its focus ring Button's either way.
const row = (props: Partial<ListRowProps>) =>
  createElement(ListRow, { ...props, children: 'src/app.ts' } as ListRowProps);
const hasFocusRing = (classes: Set<string>) => focusRing.split(' ').every((c) => classes.has(c));

describe('ListRow', () => {
  it('as="div" is a div with no button attributes, the focus ring, and its role and tabIndex', () => {
    const div = root(row({ as: 'div', role: 'treeitem', tabIndex: 0 }));
    expect(div).toMatchObject({ name: 'div', attrs: { role: 'treeitem', tabindex: '0' } });
    for (const attr of ['type', 'disabled', 'aria-pressed'])
      expect(div.attrs).not.toHaveProperty(attr);
    expect(hasFocusRing(div.classes)).toBe(true);
  });

  it('by default is a button of type button, with the focus ring', () => {
    const button = root(row({}));
    expect(button).toMatchObject({ name: 'button', attrs: { type: 'button' } });
    expect(hasFocusRing(button.classes)).toBe(true);
  });

  it('with a labelButton is a div holding its label button', () => {
    const element = row({ labelButton: { tooltip: 'Open port 3000' } });
    expect(root(element).name).toBe('div');
    expect(find(element, (t) => t.name === 'button').attrs.type).toBe('button');
  });

  it("with a second line, the label button holds it: a press on it is the label's", () => {
    const element = row({ labelButton: {}, description: 'line 3' });
    const html = renderToStaticMarkup(element);
    expect(root(element).name).toBe('div');
    expect(html).toMatch(/<button[^>]*>.*line 3.*<\/button>/);
  });

  it("a div row takes no press of its own: its label button's or its widget's", () => {
    const go = () => {};
    // @ts-expect-error a press on a bare div row reaches no keyboard
    createElement(ListRow, { as: 'div', onClick: go, children: 'x' });
    // @ts-expect-error nor beside a label button
    createElement(ListRow, { labelButton: {}, onMouseDown: go, children: 'x' });
    createElement(ListRow, { as: 'div', role: 'treeitem', widgetPress: go, children: 'x' });
    createElement(ListRow, { onClick: go, children: 'x' });
  });
});

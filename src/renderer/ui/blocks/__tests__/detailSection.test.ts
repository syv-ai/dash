import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DetailSection } from '../DetailList';
import { find, tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what a collapsible section says on first render. A click,
// Enter and Space folding it, its motion and a fold keeping its rows' state
// are checked over CDP (scripts/smoke/cdp.mjs, the gallery's folds).
type Props = Parameters<typeof DetailSection>[0];
const noop = () => {};
const section = (props: Partial<Props> = {}) =>
  createElement(DetailSection, {
    title: 'Context prompt',
    collapsible: true,
    children: createElement('p', { id: 'rows' }, 'The rows'),
    ...props,
  });
const trigger = (props?: Partial<Props>) => find(section(props), (t) => 'aria-expanded' in t.attrs);

describe('DetailSection, collapsible', () => {
  it('aria-expanded follows open', () => {
    expect(trigger({ open: true, onOpenChange: noop })).toMatchObject({
      name: 'button',
      attrs: { type: 'button', 'aria-expanded': 'true' },
    });
    expect(trigger({ open: false, onOpenChange: noop }).attrs['aria-expanded']).toBe('false');
  });

  it('names the element that holds its rows as what it controls, while open', () => {
    const props = { open: true, onOpenChange: noop };
    const id = trigger(props).attrs['aria-controls'];
    expect(id).toBeTruthy();
    const all = tags(section(props));
    const controlled = all.findIndex((t) => t.attrs.id === id);
    expect(controlled).toBeGreaterThan(-1);
    expect(all.slice(controlled).some((t) => t.attrs.id === 'rows')).toBe(true);
  });

  it('children stay mounted while shut', () => {
    expect(renderToStaticMarkup(section({ open: false, onOpenChange: noop }))).toContain(
      'The rows',
    );
    expect(renderToStaticMarkup(section({ defaultOpen: false }))).toContain('The rows');
  });

  it('a controlled section follows its prop, not defaultOpen', () => {
    expect(
      trigger({ open: false, defaultOpen: true, onOpenChange: noop }).attrs['aria-expanded'],
    ).toBe('false');
    expect(
      trigger({ open: true, defaultOpen: false, onOpenChange: noop }).attrs['aria-expanded'],
    ).toBe('true');
  });

  it('uncontrolled, it opens as defaultOpen says (open by default)', () => {
    expect(trigger().attrs['aria-expanded']).toBe('true');
    expect(trigger({ defaultOpen: false }).attrs['aria-expanded']).toBe('false');
  });

  it('the title, its summary and the folded hint sit in the trigger, under the heading', () => {
    const html = renderToStaticMarkup(
      section({
        summary: '3',
        defaultOpen: false,
        closedHint: createElement('span', null, 'passing'),
      }),
    );
    const button = html.slice(html.indexOf('<button'), html.indexOf('</button>'));
    expect(button).toContain('Context prompt');
    expect(button).toContain(' · 3');
    expect(button).toContain('passing');
    expect(html.indexOf('<h3')).toBeLessThan(html.indexOf('<button'));
  });
});

describe('DetailSection, not collapsible', () => {
  it('has no disclosure', () => {
    const html = renderToStaticMarkup(section({ collapsible: false }));
    expect(html).not.toContain('aria-expanded');
    expect(html).toContain('The rows');
  });
});

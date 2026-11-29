import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Expandable } from '../Expandable';
import { find } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: a form's optional fields on first render. Its click, motion
// and keeping a field's text while shut are checked over CDP.
type Props = Parameters<typeof Expandable>[0];
const expandable = (props: Partial<Props> = {}) =>
  createElement(Expandable, {
    label: 'Context prompt',
    hint: 'optional',
    children: createElement('textarea', { id: 'field' }),
    ...props,
  });
const trigger = (props?: Partial<Props>) =>
  find(expandable(props), (t) => 'aria-expanded' in t.attrs);

describe('Expandable', () => {
  it('aria-expanded follows open (shut by default)', () => {
    expect(trigger()).toMatchObject({
      name: 'button',
      attrs: { type: 'button', 'aria-expanded': 'false' },
    });
    expect(trigger({ defaultOpen: true }).attrs['aria-expanded']).toBe('true');
  });

  it('children stay mounted while shut', () => {
    expect(renderToStaticMarkup(expandable())).toContain('id="field"');
  });

  it('the label and its hint are the trigger, the fields outside it', () => {
    const html = renderToStaticMarkup(expandable());
    const button = html.slice(html.indexOf('<button'), html.indexOf('</button>'));
    expect(button).toContain('Context prompt');
    expect(button).toContain('optional');
    expect(button).not.toContain('id="field"');
  });
});

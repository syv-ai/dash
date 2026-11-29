import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Disclosure } from '../Disclosure';
import { find } from '@renderer/ui/__tests__/helpers/markup';

// The sidebar's fold over a list ("Other sessions"): static markup on first
// render. A click calling onOpenChange and the fold's motion are checked over CDP.
const disclosure = (open: boolean) =>
  createElement(Disclosure, {
    label: 'Other sessions (2)',
    open,
    onOpenChange: () => {},
    children: createElement('span', null, 'a session'),
  });
const trigger = (open: boolean) => find(disclosure(open), (t) => 'aria-expanded' in t.attrs);

describe('sidebar Disclosure', () => {
  it('aria-expanded follows open', () => {
    expect(trigger(true)).toMatchObject({ name: 'button', attrs: { 'aria-expanded': 'true' } });
    expect(trigger(false).attrs['aria-expanded']).toBe('false');
  });

  it('children stay mounted while shut', () => {
    expect(renderToStaticMarkup(disclosure(false))).toContain('a session');
  });

  it('the label is the trigger, the list outside it', () => {
    const html = renderToStaticMarkup(disclosure(true));
    const button = html.slice(html.indexOf('<button'), html.indexOf('</button>'));
    expect(button).toContain('Other sessions (2)');
    expect(button).not.toContain('a session');
  });
});

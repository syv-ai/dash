import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HoverCard } from '../hover-card';

const render = () =>
  renderToStaticMarkup(
    createElement(HoverCard, {
      content: 'The card body',
      footer: 'The card footer',
      children: createElement('button', { type: 'button', className: 'row' }, 'The anchor'),
    }),
  );

describe('HoverCard', () => {
  it('renders its child as the anchor, with no wrapper element', () => {
    expect(render()).toBe(
      '<button type="button" class="row" data-state="closed">The anchor</button>',
    );
  });

  it('portals nothing while closed', () => {
    const html = render();
    expect(html).not.toContain('The card body');
    expect(html).not.toContain('The card footer');
  });
});

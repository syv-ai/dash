import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { isRichTooltip, TooltipCard } from '../tooltip';

describe('isRichTooltip', () => {
  it('takes a card for a titled object', () => {
    expect(isRichTooltip({ title: 'Close editor', shortcut: ['⌘', 'W'] })).toBe(true);
    expect(isRichTooltip({ title: '5-hour limit', lines: [{ label: 'Used', value: '42%' }] })).toBe(
      true,
    );
  });

  it('leaves plain text and nodes plain', () => {
    expect(isRichTooltip('Copy path')).toBe(false);
    expect(isRichTooltip(7)).toBe(false);
    expect(isRichTooltip(createElement('span', null, 'Copy'))).toBe(false);
    expect(isRichTooltip(['a', 'b'])).toBe(false);
    expect(isRichTooltip(null)).toBe(false);
    expect(isRichTooltip(undefined)).toBe(false);
  });
});

describe('TooltipCard', () => {
  it('reads each fact as a line of text, its label before its value', () => {
    const html = renderToStaticMarkup(
      createElement(TooltipCard, {
        title: '5-hour limit',
        lines: [
          { label: 'Used', value: '42%' },
          { label: 'Resets', value: 'Thu 09:00' },
        ],
      }),
    );
    expect(html).not.toContain('<dl');
    expect(html).toContain('<span class="type-label">Used</span> 42%</p>');
    expect(html).toContain('<span class="type-label">Resets</span> Thu 09:00</p>');
  });
});

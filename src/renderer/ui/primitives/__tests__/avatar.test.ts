import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Bot } from 'lucide-react';
import { describe, it, expect } from 'vitest';
import { root } from '@renderer/ui/__tests__/helpers/markup';
import { Avatar, initials } from '../avatar';

describe('initials', () => {
  it("takes a display name's first and last words", () => {
    expect(initials('Ann Reviewer')).toBe('AR');
    expect(initials('Ann B. Reviewer')).toBe('AR');
  });

  it("takes a login's first letter, splitting on its separators", () => {
    expect(initials('nthomsencph')).toBe('N');
    expect(initials('simo787c')).toBe('S');
    expect(initials('jo-ann_lee')).toBe('JL');
  });

  it('copes with nothing to take', () => {
    expect(initials('')).toBe('?');
    expect(initials('  -- ')).toBe('?');
  });
});

describe('Avatar', () => {
  it('the fallback renders on first paint', () => {
    const html = renderToStaticMarkup(createElement(Avatar, { name: 'Ann Reviewer' }));
    expect(html).toContain('>AR</span>');
  });

  it('is hidden from assistive tech, a neutral 24px disc', () => {
    const disc = root(createElement(Avatar, { name: 'Ann Reviewer' }));
    expect(disc.name).toBe('span');
    expect(disc.attrs['aria-hidden']).toBe('true');
    for (const c of ['size-6', 'rounded-full', 'bg-select', 'text-xs', 'text-ink-2']) {
      expect(disc.classes).toContain(c);
    }
  });

  it('an icon takes the place of the initials', () => {
    const html = renderToStaticMarkup(createElement(Avatar, { name: 'Agent', icon: Bot }));
    expect(html).toContain('<svg');
    expect(html).toContain('text-icon');
    expect(html).not.toContain('>A<');
  });

  it('takes layout classes from the caller', () => {
    expect(root(createElement(Avatar, { name: 'Ann', className: 'mt-1' })).classes).toContain(
      'mt-1',
    );
  });
});

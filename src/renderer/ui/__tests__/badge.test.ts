import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Badge } from '../Badge';

/** The class tokens a rendered badge carries. */
function classes(element: React.ReactElement): Set<string> {
  const html = renderToStaticMarkup(element);
  return new Set(/class="([^"]*)"/.exec(html)?.[1]?.split(' ') ?? []);
}

describe('Badge', () => {
  it('a count badge is a sm Badge: 18px tall, 6px each side, aligned figures', () => {
    const count = classes(React.createElement(Badge, { size: 'sm' }, 128));
    for (const c of ['h-4.5', 'px-1.5', 'text-xs', 'tabular-nums', 'bg-hover', 'text-ink'])
      expect(count).toContain(c);
  });

  it('an outline count is a hairline ring, a bare one has no padding', () => {
    expect(classes(React.createElement(Badge, { size: 'sm', tone: 'outline' }, 3))).toContain(
      'border-line',
    );
    const bare = classes(
      React.createElement(Badge, { size: 'sm', tone: 'bare', className: 'px-0' }, 3),
    );
    expect(bare).toContain('px-0');
    expect(bare).not.toContain('px-1.5');
  });

  it('merged is the PR-merged tint', () => {
    const merged = classes(React.createElement(Badge, { tone: 'merged' }, 'Reviewer'));
    expect(merged).toContain('bg-pr-merged/12');
    expect(merged).toContain('text-pr-merged');
  });
});

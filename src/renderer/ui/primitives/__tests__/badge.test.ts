import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Badge } from '../badge';

/** The class tokens a rendered badge carries. */
function classes(element: React.ReactElement): Set<string> {
  const html = renderToStaticMarkup(element);
  return new Set(/class="([^"]*)"/.exec(html)?.[1]?.split(' ') ?? []);
}

describe('Badge', () => {
  it('merged is the PR-merged tint', () => {
    const merged = classes(React.createElement(Badge, { tone: 'merged' }, 'Reviewer'));
    expect(merged).toContain('bg-pr-merged/12');
    expect(merged).toContain('text-pr-merged');
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Collapsible, CollapsibleContent } from '../collapsible';

// Static markup on first render. That a lazy fold keeps its children after it
// first opens (a half-written reply surviving a fold) is checked over CDP.
const fold = (props: { open?: boolean; defaultOpen?: boolean }, lazy: boolean) =>
  renderToStaticMarkup(
    createElement(
      Collapsible,
      props,
      createElement(CollapsibleContent, { lazy }, createElement('span', null, 'the body')),
    ),
  );

describe('CollapsibleContent', () => {
  it('mounts its children while shut', () => {
    expect(fold({ open: false }, false)).toContain('the body');
  });

  it('lazy: holds its children back while shut', () => {
    const html = fold({ open: false }, true);
    expect(html).toContain('data-state="closed"');
    expect(html).not.toContain('the body');
  });

  it('lazy: mounts them once open, controlled or not', () => {
    expect(fold({ open: true }, true)).toContain('the body');
    expect(fold({ defaultOpen: true }, true)).toContain('the body');
  });
});

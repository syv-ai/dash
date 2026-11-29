import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DisclosureButton } from '../DisclosureButton';
import { Collapsible, CollapsibleContent } from '@renderer/ui/primitives';
import { find, tags } from '@renderer/ui/__tests__/helpers/markup';

// The trigger alone: the caller holds the Collapsible and what folds (a
// thread card, the project overview's archived tasks). Its click and motion
// are checked over CDP.
const card = (open: boolean) =>
  createElement(
    Collapsible,
    { open, onOpenChange: () => {} },
    createElement(DisclosureButton, null, 'Ann Reviewer'),
    createElement(CollapsibleContent, null, createElement('p', { id: 'body' }, 'The thread')),
  );
const trigger = (open: boolean) => find(card(open), (t) => 'aria-expanded' in t.attrs);

describe('DisclosureButton', () => {
  it("aria-expanded follows its Collapsible's open", () => {
    expect(trigger(true)).toMatchObject({
      name: 'button',
      attrs: { type: 'button', 'aria-expanded': 'true' },
    });
    expect(trigger(false).attrs['aria-expanded']).toBe('false');
  });

  it("names the caller's content as what it controls, while open", () => {
    const id = trigger(true).attrs['aria-controls'];
    const all = tags(card(true));
    const controlled = all.findIndex((t) => t.attrs.id === id);
    expect(controlled).toBeGreaterThan(-1);
    expect(all[controlled + 1]?.attrs.id).toBe('body');
  });

  it("the caller's content stays mounted while shut", () => {
    expect(renderToStaticMarkup(card(false))).toContain('The thread');
  });
});

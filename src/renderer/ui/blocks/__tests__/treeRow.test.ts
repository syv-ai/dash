import { createElement } from 'react';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { focusRing } from '@renderer/ui/primitives';
import { root } from '@renderer/ui/__tests__/helpers/markup';
import { TreeRow, type TreeRowContext, type TreeRowProps } from '../Tree';

// Static markup: what the row says. That a press or Enter activates it is
// checked over CDP (scripts/smoke/buttons.mjs, treeFocus.mjs).
const ctx = (tabStop: boolean): TreeRowContext => ({
  node: { key: 'a', depth: 1, open: false, focusable: true },
  selected: false,
  tabStop,
  rowRef: () => {},
  onFocusRow: () => {},
});

describe('TreeRow', () => {
  it('is its own treeitem, the roving tab stop with the focus ring', () => {
    const row = root(
      createElement(TreeRow, { ctx: ctx(true), onActivate: () => {}, children: 'a' }),
    );
    expect(row).toMatchObject({
      name: 'div',
      attrs: { role: 'treeitem', tabindex: '0', 'aria-level': '2', 'aria-expanded': 'false' },
    });
    expect(focusRing.split(' ').every((c) => row.classes.has(c))).toBe(true);
  });

  it('takes its press through onActivate, which Enter and Space share', () => {
    // A click of its own would skip the keys: the props have none.
    expectTypeOf<TreeRowProps>().not.toHaveProperty('onClick');
  });
});

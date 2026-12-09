import { createElement } from 'react';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { rowFocus } from '@renderer/ui/primitives';
import { root } from '@renderer/ui/__tests__/helpers/markup';
import { TreeRow, type TreeRowContext, type TreeRowProps } from '../Tree';

// Static markup: what the row says. Its keys are the tree's
// (`ui/hooks/__tests__/rowKeys.test.ts`); that a press activates it is
// checked over CDP (scripts/smoke/buttons.mjs, treeFocus.mjs).
const ctx = (tabStop: boolean): TreeRowContext => ({
  node: { key: 'a', depth: 1, open: false, focusable: true },
  selected: false,
  tabStop,
  rowRef: () => {},
  onFocusRow: () => {},
});

describe('TreeRow', () => {
  it('is its own treeitem, the roving tab stop with the row focus wash', () => {
    const row = root(
      createElement(TreeRow, { ctx: ctx(true), onActivate: () => {}, children: 'a' }),
    );
    expect(row).toMatchObject({
      name: 'div',
      attrs: { role: 'treeitem', tabindex: '0', 'aria-level': '2', 'aria-expanded': 'false' },
    });
    expect(rowFocus.split(' ').every((c) => row.classes.has(c))).toBe(true);
  });

  it('takes its press through onActivate, and leaves Space and Enter to the tree', () => {
    // A row's own click or Space would drift from the list grammar.
    expectTypeOf<TreeRowProps>().not.toHaveProperty('onClick');
    expectTypeOf<TreeRowProps>().not.toHaveProperty('onSpace');
  });
});

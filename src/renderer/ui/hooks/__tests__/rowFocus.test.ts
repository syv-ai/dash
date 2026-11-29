import { describe, expect, it } from 'vitest';
import type { TreeNode } from '@renderer/lib';
import { RowFocus, type RowElement } from '../rowFocus';

/*
 * The roving list's focus between its row elements, in Node: what a row's
 * ref, its going and a wait for it to render do. The keys and the scrolling
 * are checked over CDP (scripts/smoke/treeFocus.mjs, commitGraph.mjs).
 */

const node = (key: string, focusable = true): TreeNode => ({ key, depth: 0, focusable });

/** A page: which element has the focus, and the rows' fake elements. */
function page() {
  let active: unknown = 'body';
  const el = (name: string, ghost = false) => {
    const e: RowElement & { name: string } = {
      name,
      focus: () => void (active = e),
      closest: (sel: string) => (ghost && sel === '[data-ghost]' ? {} : null),
    };
    return e;
  };
  const rows = new RowFocus(
    () => active,
    () => active === 'body',
  );
  return {
    rows,
    el,
    active: () => active,
    /** The focused element goes with its row: the focus falls to the page. */
    drop: (key: string, index: number) => {
      rows.attach(key, index, null);
      active = 'body';
    },
  };
}

describe('RowFocus: the focused row leaving the list', () => {
  it('refocuses the row now at its place', () => {
    const p = page();
    const [a, b, c] = [p.el('a'), p.el('b'), p.el('c')];
    p.rows.attach('a', 0, a);
    p.rows.attach('b', 1, b);
    p.rows.attach('c', 2, c);
    p.rows.focus('b');
    p.drop('b', 1);
    // Staged: b left this list; c now stands at 1.
    expect(p.rows.refocusAt([node('a'), node('c')])).toBe(1);
  });

  it('past a heading to the next row; at the end, the row before', () => {
    const p = page();
    p.rows.attach('x', 2, p.el('x'));
    p.rows.focus('x');
    p.drop('x', 2);
    expect(p.rows.refocusAt([node('a'), node('b'), node('h', false), node('c')])).toBe(3);

    p.rows.attach('z', 2, p.el('z'));
    p.rows.focus('z');
    p.drop('z', 2);
    expect(p.rows.refocusAt([node('a'), node('b')])).toBe(1);
  });

  it("not after a render's null-then-new ref pair on the focused row", () => {
    const p = page();
    const a = p.el('a');
    p.rows.attach('a', 0, a);
    p.rows.focus('a');
    p.rows.attach('a', 0, null);
    p.rows.attach('a', 0, a);
    expect(p.rows.refocusAt([node('a')])).toBe(-1);
  });

  it('not for a row that scrolled out of the window, then or once it goes later', () => {
    const p = page();
    p.rows.attach('a', 0, p.el('a'));
    p.rows.focus('a');
    p.drop('a', 0); // unmounted by the scroll: still in the list
    expect(p.rows.refocusAt([node('a'), node('b')])).toBe(-1);
    // Removed later, while the person reads elsewhere: nothing is grabbed.
    expect(p.rows.refocusAt([node('b')])).toBe(-1);
  });

  it('not when the focus is somewhere else by then', () => {
    const p = page();
    p.rows.attach('a', 0, p.el('a'));
    p.rows.focus('a');
    p.rows.attach('a', 0, null);
    p.el('terminal').focus();
    expect(p.rows.refocusAt([node('b')])).toBe(-1);
  });

  it("a ghost of the row (VirtualList's, still covering) is no row", () => {
    const p = page();
    const a = p.el('a');
    p.rows.attach('a', 0, a);
    p.rows.focus('a');
    p.drop('a', 0);
    p.rows.attach('a', 0, p.el('ghost of a', true));
    expect(p.rows.refocusAt([node('b')])).toBe(0);
    p.rows.focus('a'); // no element for a: the ghost wasn't kept
    expect(p.active()).toBe('body');
  });
});

describe('RowFocus: a row focused as it renders', () => {
  it('takes the focus as it attaches', () => {
    const p = page();
    p.rows.focus('far');
    const far = p.el('far');
    p.rows.attach('far', 40, far);
    expect(p.active()).toBe(far);
  });

  it('not once the wait expired, or a rendered row was focused since', () => {
    const p = page();
    p.rows.focus('far');
    p.rows.expire('far');
    p.rows.attach('far', 40, p.el('far'));
    expect(p.active()).toBe('body');

    const near = p.el('near');
    p.rows.attach('near', 1, near);
    p.rows.focus('later');
    p.rows.focus('near');
    p.rows.attach('later', 50, p.el('later'));
    expect(p.active()).toBe(near);
  });
});

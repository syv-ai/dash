import { describe, expect, it } from 'vitest';
import type { TreeNode } from '@renderer/lib';
import { RowFocus, type RowAnchor, type RowElement } from '../rowFocus';

/*
 * The roving list's focus between its row elements, in Node: what a row's
 * ref, its going and a wait for it to render do. A commit is played as React
 * runs one: refs detach and attach, the list's `nodes` is committed, then
 * the microtasks run. The keys and the scrolling are checked over CDP
 * (scripts/smoke/treeFocus.mjs, commitGraph.mjs).
 */

const node = (key: string, focusable = true): TreeNode => ({ key, depth: 0, focusable });
const list = (...keys: string[]) => keys.map((k) => node(k));

type Fake = RowElement & { name: string };

/** A page: which element has the focus, the rows' fake elements, the list as committed. */
function page(initial: readonly TreeNode[], anchor?: RowAnchor) {
  let active: unknown = 'body';
  let nodes = initial;
  const queue: (() => void)[] = [];
  const refocused: number[] = [];
  const el = (name: string, { ghost = false, inside = [] as Fake[] } = {}) => {
    const e: Fake = {
      name,
      focus: () => void (active = e),
      closest: (sel: string) => (sel === '[data-ghost]' && ghost ? {} : null),
      contains: (other) => other === e || inside.includes(other as Fake),
    };
    return e;
  };
  const mounted = new Map<string, Fake>();
  const rows = new RowFocus(
    {
      active: () => active,
      // A dialog around the list: its focus trap may hold the focus by then.
      onPage: () => active === 'body' || active === 'dialog',
      nodes: () => nodes,
      later: (run) => queue.push(run),
      refocus: (index) => refocused.push(index),
    },
    anchor,
  );
  /** A row's element mounts (its ref). */
  const mount = (key: string, e: Fake) => {
    mounted.set(key, e);
    rows.attach(key, e);
  };
  /** The key's element unmounts (its ref's cleanup). */
  const unmount = (key: string) => {
    const e = mounted.get(key);
    if (e) rows.detach(key, e);
    mounted.delete(key);
  };
  return {
    rows,
    el,
    mount,
    unmount,
    refocused,
    active: () => active,
    /** Focus an element that isn't a row (a row's button, the terminal). */
    focusOn: (e: unknown) => void (active = e),
    /**
     * A commit: `detach` rows go (the focus, if in one, falls to the page),
     * `attach` rows mount, the list is now `next`, then the microtasks run.
     */
    commit: ({ detach = [] as string[], attach = [] as [string, Fake][], next = nodes }) => {
      for (const key of detach) unmount(key);
      if (detach.length && typeof active === 'object') active = 'body';
      for (const [key, e] of attach) mount(key, e);
      nodes = next;
      for (const run of queue.splice(0)) run();
    },
  };
}

describe('RowFocus: the focused row leaving the list', () => {
  it('refocuses the row now at its place', () => {
    const p = page(list('a', 'b', 'c'));
    for (const k of ['a', 'b', 'c']) p.mount(k, p.el(k));
    p.rows.focus('b');
    // Staged: b left this list; c now stands at 1.
    p.commit({ detach: ['b'], next: list('a', 'c') });
    expect(p.refocused).toEqual([1]);
  });

  it('past a heading to the next row; at the end, the row before', () => {
    const p = page([node('a'), node('b'), node('x'), node('h', false), node('c')]);
    p.mount('x', p.el('x'));
    p.rows.focus('x');
    p.commit({ detach: ['x'], next: [node('a'), node('b'), node('h', false), node('c')] });
    expect(p.refocused).toEqual([3]);

    const q = page(list('a', 'b', 'z'));
    q.mount('z', q.el('z'));
    q.rows.focus('z');
    q.commit({ detach: ['z'], next: list('a', 'b') });
    expect(q.refocused).toEqual([1]);
  });

  it('when the focus was inside the row (its stage button)', () => {
    const p = page(list('a', 'b'));
    const button = p.el('stage a');
    p.mount('a', p.el('a', { inside: [button] }));
    p.focusOn(button);
    p.commit({ detach: ['a'], next: list('b') });
    expect(p.refocused).toEqual([0]);
  });

  it('when a dialog around the list took the focus as the row went', () => {
    const p = page(list('a', 'b'));
    p.mount('a', p.el('a'));
    p.rows.focus('a');
    p.unmount('a');
    p.focusOn('dialog');
    p.commit({ next: list('b') });
    expect(p.refocused).toEqual([0]);
  });

  it("not for a replaced element's late detach; the key keeps its row", () => {
    const p = page(list('a'));
    const old = p.el('a');
    const now = p.el('a again');
    p.mount('a', old);
    p.mount('a', now);
    p.rows.focus('a');
    p.rows.detach('a', old);
    p.commit({ next: list() });
    expect(p.refocused).toEqual([]);
    expect(p.rows.focus('a')).toBeNull();
  });

  it('not for a row that scrolled out of the window, then or once it goes later', () => {
    const p = page(list('a', 'b'));
    p.mount('a', p.el('a'));
    p.rows.focus('a');
    // Unmounted by the scroll: only the window re-rendered, a is still listed.
    p.commit({ detach: ['a'] });
    // Removed later, while the focus is on the page: nothing is grabbed.
    p.commit({ next: list('b') });
    expect(p.refocused).toEqual([]);
  });

  it('not when the focus is somewhere else by then', () => {
    const p = page(list('a', 'b'));
    p.mount('a', p.el('a'));
    p.rows.focus('a');
    p.unmount('a');
    p.focusOn('terminal');
    p.commit({ next: list('b') });
    expect(p.refocused).toEqual([]);
  });

  it("a ghost of the row (VirtualList's, still covering) is no row", () => {
    const p = page(list('a', 'b'));
    p.mount('a', p.el('a'));
    p.rows.focus('a');
    p.commit({
      detach: ['a'],
      attach: [['a', p.el('ghost of a', { ghost: true })]],
      next: list('b'),
    });
    expect(p.refocused).toEqual([0]);
    expect(p.rows.focus('a')).not.toBeNull(); // no element for a: the ghost wasn't kept
    expect(p.active()).toBe('body');
  });
});

describe("RowFocus: a gone row's neighbour", () => {
  // Changed-only Files: staging app puts Staged, with app in it, above.
  const unstaged = [node('U', false), node('u:app'), node('u:util')];
  const staged = [node('S', false), node('s:app'), node('U', false), node('u:util')];

  it('takes the focus wherever rows put in above moved it', () => {
    const p = page(unstaged, 'neighbour');
    p.mount('u:app', p.el('u:app'));
    p.rows.focus('u:app');
    p.commit({ detach: ['u:app'], next: staged });
    expect(p.refocused).toEqual([3]);
  });

  it('by index, the row now at the place takes it (the same file, staged)', () => {
    const p = page(unstaged);
    p.mount('u:app', p.el('u:app'));
    p.rows.focus('u:app');
    p.commit({ detach: ['u:app'], next: staged });
    expect(p.refocused).toEqual([1]);
  });
});

describe('RowFocus: a row focused as it renders', () => {
  it('takes the focus as it attaches; a rendered row is focused at once', () => {
    const p = page([]);
    expect(p.rows.focus('far')).not.toBeNull();
    const far = p.el('far');
    p.mount('far', far);
    expect(p.active()).toBe(far);
    expect(p.rows.focus('far')).toBeNull();
  });

  it('not once its wait expired, or a rendered row was focused since', () => {
    const p = page([]);
    p.rows.expire(p.rows.focus('far')!);
    p.mount('far', p.el('far'));
    expect(p.active()).toBe('body');

    const near = p.el('near');
    p.mount('near', near);
    p.rows.focus('later');
    p.rows.focus('near');
    p.mount('later', p.el('later'));
    expect(p.active()).toBe(near);
  });

  it("an earlier wait's expiry doesn't end a later one for the same row", () => {
    const p = page([]);
    const first = p.rows.focus('far')!;
    p.rows.focus('far');
    p.rows.expire(first);
    const far = p.el('far');
    p.mount('far', far);
    expect(p.active()).toBe(far);
  });
});

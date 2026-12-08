import { describe, expect, it, vi } from 'vitest';
import type { TreeNode } from '@renderer/lib';
import { RowKeys, type RowKeyEvent, type RowKeyHandlers } from '../rowKeys';

/*
 * A list's keys on its rows (`useRovingList`, so `Tree` and every list on
 * it), in Node: which handler a key reaches, and whether the key is taken.
 * That a real key moves the focus is checked over CDP (scripts/smoke).
 */

const nodes: TreeNode[] = [
  { key: 'src', depth: 0, open: false, focusable: true, label: 'src' },
  { key: 'readme', depth: 0, focusable: true, label: 'README.md' },
  { key: 'util', depth: 0, focusable: true, label: 'util.ts' },
];

/** A key on the row `on` (a row's own element carries its key), or on a control inside it. */
function key(name: string, on: string | null, at = 0): RowKeyEvent & { prevented: boolean } {
  const e = {
    key: name,
    altKey: false,
    metaKey: false,
    ctrlKey: false,
    timeStamp: at,
    target: { dataset: on === null ? {} : { key: on } } as unknown as EventTarget,
    prevented: false,
    preventDefault: () => void (e.prevented = true),
  };
  return e;
}

const handlers = (): Required<RowKeyHandlers> => ({
  focus: vi.fn(),
  toggle: vi.fn(),
  show: vi.fn(),
  open: vi.fn(),
});

describe('RowKeys', () => {
  it('Space shows a row and Enter opens it, each taking the key', () => {
    const on = handlers();
    const space = key(' ', 'readme');
    const enter = key('Enter', 'util');
    new RowKeys().handle(space, nodes, on);
    new RowKeys().handle(enter, nodes, on);
    expect(on.show).toHaveBeenCalledWith(1);
    expect(on.open).toHaveBeenCalledWith(2);
    expect(space.prevented && enter.prevented).toBe(true);
  });

  it('Space and Enter on a branch toggle it', () => {
    const on = handlers();
    new RowKeys().handle(key(' ', 'src'), nodes, on);
    new RowKeys().handle(key('Enter', 'src'), nodes, on);
    expect(on.toggle).toHaveBeenCalledTimes(2);
    expect(on.show).not.toHaveBeenCalled();
  });

  it('a key on a control inside a row is the control’s', () => {
    const on = handlers();
    const e = key('Enter', null);
    expect(new RowKeys().handle(e, nodes, on)).toBe(false);
    expect(on.open).not.toHaveBeenCalled();
    expect(e.prevented).toBe(false);
  });

  it('a list with nothing to show opens on Space; one with neither leaves the key to the row', () => {
    const open = vi.fn();
    new RowKeys().handle(key(' ', 'readme'), nodes, { focus: vi.fn(), open });
    expect(open).toHaveBeenCalledWith(1);
    const e = key('Enter', 'readme');
    expect(new RowKeys().handle(e, nodes, { focus: vi.fn() })).toBe(false);
    expect(e.prevented).toBe(false);
  });

  it('typing jumps to the row it names, the search growing while the keys come quickly', () => {
    const on = handlers();
    const keys = new RowKeys();
    keys.handle(key('u', 'src', 1000), nodes, on);
    keys.handle(key('t', 'util', 1200), nodes, on);
    keys.handle(key('r', 'util', 3000), nodes, on);
    expect(vi.mocked(on.focus).mock.calls).toEqual([[2], [2], [1]]);
  });

  it('leaves a chord to the dispatcher', () => {
    const on = handlers();
    const e = { ...key('Enter', 'readme'), metaKey: true };
    expect(new RowKeys().handle(e, nodes, on)).toBe(false);
    expect(on.open).not.toHaveBeenCalled();
  });
});

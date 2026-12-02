import { describe, expect, it, vi } from 'vitest';
import { DragReorder } from '../useDragReorder';

/*
 * Drag to reorder, played as the browser fires it: dragstart on a row, a
 * dragover per row passed, then a drop wherever the release was taken (a
 * row's bubbles up to the list around it), then dragend. Esc, or a release
 * outside the window, fires no drop.
 */

type Item = { id: string };
const event = () => ({
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
  currentTarget: null,
  dataTransfer: { dropEffect: 'none', effectAllowed: 'none' } as DataTransfer,
});

function list(...ids: string[]) {
  let items: Item[] = ids.map((id) => ({ id }));
  const onCommit = vi.fn();
  const drag = new DragReorder<Item>(
    () => ({
      onReorder: (_g, reordered) => void (items = reordered),
      onCommit,
      getItems: () => items,
    }),
    () => {},
  );
  const row = (id: string) => drag.handlers(id, items);
  return { drag, row, onCommit, order: () => items.map((t) => t.id).join('') };
}

describe('DragReorder', () => {
  it('keeps the previewed order when the release lands on the list between rows', () => {
    const l = list('a', 'b', 'c');
    l.row('a').onDragStart(event());
    l.row('c').onDragOver(event());
    expect(l.order()).toBe('bca');
    l.drag.list().onDrop(event());
    l.row('a').onDragEnd();
    expect(l.order()).toBe('bca');
    expect(l.onCommit).toHaveBeenCalledOnce();
  });

  it("keeps it when the release lands on a row: the row's drop bubbles to the list", () => {
    const l = list('a', 'b', 'c');
    l.row('a').onDragStart(event());
    l.row('c').onDragOver(event());
    const drop = event();
    l.row('c').onDrop(drop);
    expect(drop.stopPropagation).not.toHaveBeenCalled();
    l.drag.list().onDrop(drop);
    l.row('a').onDragEnd();
    expect(l.order()).toBe('bca');
  });

  it('puts the order back when the drag ends with no drop in the list', () => {
    const l = list('a', 'b', 'c');
    l.row('a').onDragStart(event());
    l.row('c').onDragOver(event());
    l.row('a').onDragEnd();
    expect(l.order()).toBe('abc');
    expect(l.onCommit).not.toHaveBeenCalled();
  });

  it('has the list take only its own drag, not a file from the desktop', () => {
    const l = list('a', 'b');
    const idle = event();
    l.drag.list().onDragOver(idle);
    expect(idle.preventDefault).not.toHaveBeenCalled();
    l.row('a').onDragStart(event());
    const during = event();
    l.drag.list().onDragOver(during);
    expect(during.preventDefault).toHaveBeenCalled();
  });
});

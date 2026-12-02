import { describe, expect, it, vi } from 'vitest';
import { DragReorder } from '../useDragReorder';

/*
 * Drag to reorder, played as the browser fires it: dragstart on a row, a
 * dragover per row passed, then the drop (on whatever took it) and dragend,
 * whose `dropEffect` is 'none' when the drag was cancelled (Esc, or a release
 * outside the window) and 'move' when a row or the list took the release.
 */

type Item = { id: string };
const event = (dropEffect: DataTransfer['dropEffect'] = 'move') => ({
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
  currentTarget: null,
  dataTransfer: {
    dropEffect,
    effectAllowed: 'none',
    setDragImage: vi.fn(),
  } as unknown as DataTransfer,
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
  const order = () => items.map((t) => t.id).join('');
  /** Drag `from` over `to`, as a pass of the pointer previews it. */
  const dragOver = (from: string, to: string) => {
    drag.handlers(from, items).onDragStart(event());
    drag.handlers(to, items).onDragOver(event());
  };
  return { drag, order, onCommit, dragOver, items: () => items };
}

describe('DragReorder', () => {
  it('keeps the previewed order when the release lands on something that took it', () => {
    const l = list('a', 'b', 'c');
    l.dragOver('a', 'c');
    expect(l.order()).toBe('bca');
    // Released on a row of another list (a task row under a project drag): no own onDrop.
    l.drag.handlers('a', l.items()).onDragEnd(event('move'));
    expect(l.order()).toBe('bca');
    expect(l.onCommit).toHaveBeenCalledOnce();
  });

  it('puts the order back when the drag is cancelled', () => {
    const l = list('a', 'b', 'c');
    l.dragOver('a', 'c');
    l.drag.handlers('a', l.items()).onDragEnd(event('none'));
    expect(l.order()).toBe('abc');
    expect(l.onCommit).not.toHaveBeenCalled();
  });

  it('has the list take a release between rows only while its own drag runs', () => {
    const l = list('a', 'b');
    const idle = event();
    l.drag.list().onDragOver(idle);
    expect(idle.preventDefault).not.toHaveBeenCalled();
    l.drag.handlers('a', l.items()).onDragStart(event());
    const during = event();
    l.drag.list().onDragOver(during);
    expect(during.preventDefault).toHaveBeenCalled();
  });
});

import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/** What a drag event of this hook reads: React's and the DOM's alike. */
interface DragEventLike {
  preventDefault(): void;
  stopPropagation(): void;
  readonly currentTarget: EventTarget | null;
  readonly dataTransfer: DataTransfer | null;
}

export interface DragHandlers {
  onDragStart: (e: React.DragEvent<HTMLElement>) => void;
  onDragOver: (e: React.DragEvent<HTMLElement>) => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
  onDragEnd: (e: React.DragEvent<HTMLElement>) => void;
}

/** The list around the rows: it takes a release between or under them as a drop. */
export interface DragListHandlers {
  onDragOver: (e: React.DragEvent<HTMLElement>) => void;
  onDrop: (e: React.DragEvent<HTMLElement>) => void;
}

export interface DragReorderOptions<T extends { id: string }> {
  onReorder: (groupId: string | undefined, reordered: T[]) => void;
  onCommit?: (groupId: string | undefined, reordered: T[]) => void;
  getItems: (groupId: string | undefined) => T[];
}

/**
 * The drag's state and rules, without React. A drag ends kept wherever a
 * release landed on something that took it (any row of the list, or the list
 * itself); Esc, or a release outside the window, ends it with no drop
 * (`dropEffect` 'none' on dragend, the HTML drag model) and puts the order back.
 */
export class DragReorder<T extends { id: string }> {
  private dragId: string | null = null;
  private groupId: string | undefined = undefined;
  private initialOrder: string[] | null = null;

  constructor(
    private readonly options: () => DragReorderOptions<T>,
    private readonly setDragging: (id: string | null) => void,
  ) {}

  handlers(itemId: string, items: T[], groupId?: string) {
    return {
      onDragStart: (e: DragEventLike) => {
        this.dragId = itemId;
        this.groupId = groupId;
        this.initialOrder = items.map((t) => t.id);
        this.setDragging(itemId);
        if (!e.dataTransfer) return;
        e.dataTransfer.effectAllowed = 'move';
        const el = e.currentTarget as HTMLElement | null;
        if (el) e.dataTransfer.setDragImage(el, el.offsetWidth / 2, el.offsetHeight / 2);
      },
      onDragOver: (e: DragEventLike) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        const fromId = this.dragId;
        if (!fromId || fromId === itemId || this.groupId !== groupId) return;
        const fromIdx = items.findIndex((t) => t.id === fromId);
        const toIdx = items.findIndex((t) => t.id === itemId);
        if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
        const reordered = [...items];
        const [moved] = reordered.splice(fromIdx, 1);
        reordered.splice(toIdx, 0, moved!);
        this.options().onReorder(groupId, reordered);
      },
      onDrop: (e: DragEventLike) => {
        e.preventDefault();
        e.stopPropagation();
      },
      onDragEnd: (e: DragEventLike) => this.end(e.dataTransfer?.dropEffect !== 'none'),
    };
  }

  /** Only while this drag runs, so the list doesn't take other drags (a file from the desktop). */
  list() {
    return {
      onDragOver: (e: DragEventLike) => {
        if (!this.dragId) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      },
      onDrop: (e: DragEventLike) => {
        if (this.dragId) e.preventDefault();
      },
    };
  }

  private end(dropped: boolean): void {
    const { groupId, initialOrder } = this;
    this.dragId = null;
    this.groupId = undefined;
    this.initialOrder = null;
    this.setDragging(null);
    if (!initialOrder) return;
    const { getItems, onReorder, onCommit } = this.options();
    const finalItems = getItems(groupId);
    const unchanged =
      finalItems.length === initialOrder.length &&
      finalItems.every((t, i) => t.id === initialOrder[i]);
    if (unchanged) return;
    if (!dropped) {
      const byId = new Map(finalItems.map((t) => [t.id, t]));
      onReorder(
        groupId,
        initialOrder.map((id) => byId.get(id)).filter((t): t is T => !!t),
      );
      return;
    }
    onCommit?.(groupId, finalItems);
  }
}

/**
 * Drag to reorder: `onReorder` previews the order on every dragOver,
 * `onCommit` persists it on a drop, and `getItems` reads the final order
 * after the previews. `groupId` is undefined for an ungrouped list. Spread
 * `listHandlers` on the list around the rows.
 */
export function useDragReorder<T extends { id: string }>(
  options: DragReorderOptions<T>,
): {
  draggingId: string | null;
  getDragHandlers: (itemId: string, items: T[], groupId?: string) => DragHandlers;
  listHandlers: DragListHandlers;
} {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  });
  const [drag] = useState(() => new DragReorder<T>(() => latest.current, setDraggingId));
  const getDragHandlers = useCallback(
    (itemId: string, items: T[], groupId?: string) => drag.handlers(itemId, items, groupId),
    [drag],
  );
  const [listHandlers] = useState(() => drag.list());
  return { draggingId, getDragHandlers, listHandlers };
}

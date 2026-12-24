import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { cn } from '@renderer/lib';
import { handleLook } from './resizable';

/*
 * A row of columns whose widths the caller holds, with handles that ask for
 * new ones: nothing here keeps, clamps or stores a width. For columns that
 * keep their own widths, `ResizablePanelGroup`.
 */

interface ColumnBase {
  id: string;
  /** Ease the row's width changes while true (index.css, `--panel-ease`). */
  animate?: boolean;
  children?: ReactNode;
}

/** A column that takes the width the others leave. */
interface FillColumnProps extends ColumnBase {
  size?: undefined;
}

/** A column as wide as told, px. */
interface SizedColumnProps extends ColumnBase {
  size: number;
  /** Its least width open, and the most its handle can give it. */
  minSize: number;
  maxSize: number;
  collapsed: boolean;
  collapsedSize: number;
  /** Its handle asks for a width: the pointer's place or a key's step, as it
   *  is; the caller clamps it, or collapses the column. */
  onSizeChange: (px: number) => void;
  /** The drag or the key press that asked is over. */
  onSizeCommit: () => void;
  /** The drag was taken away (a system gesture): back to where it began. */
  onSizeCancel: () => void;
  /** Enter on its handle. */
  onCollapsedChange: (collapsed: boolean) => void;
  /** A double-click on its handle: back to the default width. */
  onReset: () => void;
}

type ColumnProps = FillColumnProps | SizedColumnProps;

const RowColumns = createContext<readonly ColumnProps[]>([]);

const isColumn = (child: ReactNode): child is ReactElement<ColumnProps> =>
  isValidElement(child) && child.type === Column;

const track = ({ size }: ColumnProps) => (size === undefined ? 'minmax(0,1fr)' : `${size}px`);

/** The row: `Column`s, one with no `size`, and their `ColumnHandle`s, all its
 *  direct children, as it reads its tracks from their props. */
export function Columns({ className, children }: { className?: string; children: ReactNode }) {
  const parts = Children.toArray(children);
  const columns = parts.filter(isColumn).map((column) => column.props);
  // A handle's own track has no width: it straddles the edge (`handleLook`).
  const tracks = parts.map((part) => (isColumn(part) ? track(part.props) : '0px'));
  return (
    <RowColumns.Provider value={columns}>
      <div
        data-slot="columns"
        data-animating={columns.some((column) => column.animate) || undefined}
        className={cn('grid min-h-0 w-full grid-cols-(--columns) grid-rows-1', className)}
        style={{ '--columns': tracks.join(' ') } as CSSProperties}
      >
        {children}
      </div>
    </RowColumns.Provider>
  );
}

export function Column({ id, animate, children }: ColumnProps) {
  return (
    <div
      id={id}
      // As a `ResizablePanel`'s, which the smoke run finds both by.
      data-testid={id}
      data-slot="resizable-panel"
      data-animating={animate || undefined}
      className="h-full min-w-0 overflow-clip"
    >
      {children}
    </div>
  );
}

/** How far an arrow key moves a handle, as a share of the row. */
const KEY_STEP = 0.05;

/**
 * The handle on the edge of `column` that faces the column that fills: a
 * WAI-ARIA window splitter whose value is that column's width. Arrows move
 * it, Home takes it as far left and End as far right as it goes, Enter
 * collapses and opens the column, F6 goes to the row's next handle.
 */
export function ColumnHandle({ column: id }: { column: string }) {
  const columns = useContext(RowColumns);
  const at = columns.findIndex((column) => column.id === id);
  const column = columns[at];
  if (column?.size === undefined)
    throw new Error(`ColumnHandle: no sized column "${id}" beside it`);
  /** Which way widens the column: right for one before the column that fills. */
  const outward = at < columns.findIndex((other) => other.size === undefined) ? 1 : -1;

  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  // A drag outlives the render it began in.
  const latest = useRef(column);
  latest.current = column;
  const cancelDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelDrag.current?.(), []);

  const onPointerDown = (down: ReactPointerEvent<HTMLDivElement>) => {
    if (down.defaultPrevented || down.button !== 0 || cancelDrag.current) return;
    // No mousedown follows, so the keyboard stays where it was.
    down.preventDefault();
    const handle = down.currentTarget;
    const { pointerId, clientX: from } = down;
    const { size } = column;
    handle.setPointerCapture(pointerId);

    let moved = false;
    const listening = new AbortController();
    const end = (how: 'commit' | 'cancel') => {
      listening.abort();
      cancelDrag.current = null;
      setDragging(false);
      if (!moved) return;
      if (how === 'commit') latest.current.onSizeCommit();
      else latest.current.onSizeCancel();
    };
    const follow = (e: PointerEvent) => {
      if (!moved && e.clientX === from) return;
      moved = true;
      latest.current.onSizeChange(size + outward * (e.clientX - from));
    };
    const listen = (
      type: 'pointermove' | 'pointerup' | 'pointercancel',
      run: (e: PointerEvent) => void,
    ) =>
      handle.ownerDocument.addEventListener(type, (e) => e.pointerId === pointerId && run(e), {
        signal: listening.signal,
      });
    listen('pointermove', (e) => {
      // Let go where no pointerup reached the page: this is a later hover.
      if (e.buttons === 0) end('commit');
      else follow(e);
    });
    listen('pointerup', (e) => {
      follow(e);
      end('commit');
    });
    listen('pointercancel', () => end('cancel'));
    window.addEventListener('blur', () => end('commit'), { signal: listening.signal });
    cancelDrag.current = () => end('cancel');
    setDragging(true);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented) return;
    const handle = e.currentTarget;
    const { size, minSize, maxSize, collapsed, collapsedSize } = column;
    const ask = (px: number) => {
      column.onSizeChange(px);
      column.onSizeCommit();
    };
    const step = (direction: 1 | -1) => {
      const by = KEY_STEP * (handle.parentElement?.clientWidth ?? 0);
      if (direction === outward) ask(collapsed ? Math.max(minSize, size + by) : size + by);
      else if (!collapsed) ask(size <= minSize ? collapsedSize : size - by);
    };
    switch (e.key) {
      case 'ArrowLeft':
        step(-1);
        break;
      case 'ArrowRight':
        step(1);
        break;
      case 'Home':
        ask(outward === 1 ? collapsedSize : maxSize);
        break;
      case 'End':
        ask(outward === 1 ? maxSize : collapsedSize);
        break;
      case 'Enter':
        column.onCollapsedChange(!collapsed);
        break;
      case 'F6': {
        const handles = [
          ...(handle.parentElement?.querySelectorAll<HTMLElement>(':scope > [role=separator]') ??
            []),
        ];
        const next = handles.indexOf(handle) + (e.shiftKey ? -1 : 1);
        handles.at(next % handles.length)?.focus({ preventScroll: true });
        break;
      }
      default:
        return;
    }
    e.preventDefault();
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-controls={id}
      aria-valuenow={Math.round(column.size)}
      aria-valuemin={Math.round(column.collapsedSize)}
      aria-valuemax={Math.round(column.maxSize)}
      data-slot="resizable-handle"
      data-separator={dragging ? 'active' : hovered ? 'hover' : 'inactive'}
      className={cn(
        handleLook,
        'cursor-ew-resize touch-none',
        // Grabbed from as far as a `ResizableHandle`, whose library reaches
        // past its box: 10px across, 20 for a coarse pointer.
        'before:absolute before:-inset-x-px before:inset-y-0 pointer-coarse:before:-inset-x-1.5',
      )}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onPointerDown={onPointerDown}
      onDoubleClick={column.onReset}
      onKeyDown={onKeyDown}
    />
  );
}

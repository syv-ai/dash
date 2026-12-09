import { cva } from 'class-variance-authority';
import * as React from 'react';
import { useCallback, useMemo, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn, type TreeNode } from '@renderer/lib';
import {
  listRowParts,
  type ListRowLookProps,
  VirtualList,
  type VirtualListHandle,
} from '@renderer/ui/components';
import { focusRing, Tooltip, type TooltipContent } from '@renderer/ui/primitives';
import { useReveal, useRovingList, type Reveal } from '@renderer/ui/hooks';

const VARIANTS = {
  panel: { gap: 0 },
  sidebar: { gap: 1 },
} as const;

/** Each variant's padding round the rows (the list's className). */
const treePadding = cva('', {
  variants: { variant: { panel: '', sidebar: 'px-2 pt-1 pb-3' } },
});

/** What `Tree` hands each row it renders. */
export interface TreeRowContext {
  /** The row as the keys see it: its key, depth, open state. */
  node: TreeNode;
  selected: boolean;
  /** The roving tab stop: the one row Tab lands on. */
  tabStop: boolean;
  rowRef: React.RefCallback<HTMLElement>;
  /** The row took focus (a click, Tab): it becomes the tab stop. */
  onFocusRow: () => void;
}

/** `nodeOf` for rows that carry their own `TreeNode` fields. */
export const ownNode = (row: TreeNode): TreeNode => row;

export interface TreeProps<R> {
  /** Every row on show, in order: the tree flattened (a closed branch's
   *  children left out), headings and gaps included. */
  rows: readonly R[];
  /** A row as the keys see it (identity for rows that are `TreeNode`s). */
  nodeOf: (row: R) => TreeNode;
  /** The row that reads as current (select tint, the default tab stop). */
  isSelected: (row: R, index: number) => boolean;
  /** Open or close a branch (Right, Left; Space and Enter on it). The
   *  caller owns which are open. */
  onToggle: (row: R, index: number) => void;
  /** Space on a leaf: show it without leaving the tree (a file's preview);
   *  absent, Space opens it. */
  onShowRow?: (row: R, index: number) => void;
  /** Enter on a leaf: open it and move focus into what opened. */
  onOpenRow?: (row: R, index: number) => void;
  /** Renders a row; an item spreads `ctx` into a `TreeRow`. */
  renderRow: (row: R, ctx: TreeRowContext, index: number) => React.ReactNode;
  /** A row's height before it is measured. */
  estimateSize: (row: R) => number;
  /** Bring a row into view once it is there, once per request: a new
   *  object asks again, one at mount included; null cancels a waiting one.
   *  Pass one only when its row can be in this tree. */
  reveal?: Reveal<R> | null;
  /** The tree's own element, for a caller that answers for the focused row
   *  from it (a pane command); may return its teardown. */
  rootRef?: (el: HTMLElement) => (() => void) | undefined;
  /** Layout only: size the scroller (`min-h-0 flex-1`). */
  className?: string;
  /** `panel` (a sidebar panel's tree: Files, the editor modal) or `sidebar`
   *  (the app sidebar's lists: wider gutters, a pixel between rows). */
  variant?: keyof typeof VARIANTS;
  /** 8px above the first row, when nothing heads the tree. */
  gapAbove?: boolean;
  'aria-label'?: string;
}

/**
 * The app's one tree: the file trees and the left sidebar's projects and
 * tasks. Rows come in flat (the caller flattens its own model) and windowed,
 * so a repo-sized tree stays light, and move calmly as they change
 * (`VirtualList`). The tree owns focus and the keys (one tab stop and the
 * list grammar; `useRovingList`) and the selection's tint; the caller owns
 * the rows, which branches are open, what a row shows and opens, and every
 * row's look (`TreeRow`).
 */
export function Tree<R>({
  rows,
  nodeOf,
  isSelected,
  onToggle,
  onShowRow,
  onOpenRow,
  renderRow,
  estimateSize,
  reveal = null,
  rootRef,
  className,
  variant = 'panel',
  gapAbove,
  'aria-label': ariaLabel,
}: TreeProps<R>) {
  const listRef = useRef<VirtualListHandle>(null);

  const nodes = useMemo(() => rows.map(nodeOf), [rows, nodeOf]);
  const keys = useMemo(() => nodes.map((n) => n.key), [nodes]);
  const selectedIndex = rows.findIndex((r, i) => isSelected(r, i));
  const roving = useRovingList({
    nodes,
    selectedIndex,
    scrollToIndex: (index) => listRef.current?.scrollToIndex(index),
    onToggle: (index) => onToggle(rows[index]!, index),
    onShow: onShowRow && ((index) => onShowRow(rows[index]!, index)),
    onOpen: onOpenRow && ((index) => onOpenRow(rows[index]!, index)),
    // Rows come in above as one goes (a staged file and its Staged heading;
    // a task gone active, in the sidebar): the row beside it is the place.
    anchor: 'neighbour',
  });
  useReveal({ rows, reveal, list: roving });
  const { listRef: rovingRef } = roving;
  const ref = useCallback(
    (el: HTMLElement | null) => {
      rovingRef(el);
      const off = el && rootRef?.(el);
      return () => {
        rovingRef(null);
        off?.();
      };
    },
    [rovingRef, rootRef],
  );

  return (
    <VirtualList
      role="tree"
      aria-label={ariaLabel}
      handleRef={listRef}
      ref={ref}
      onKeyDown={roving.onKeyDown}
      className={cn(treePadding({ variant }), className)}
      gapAbove={gapAbove}
      gap={VARIANTS[variant].gap}
      keys={keys}
      estimateSize={(i) => estimateSize(rows[i]!)}
    >
      {(i) => {
        const row = rows[i]!;
        const node = nodes[i]!;
        return renderRow(
          row,
          {
            node,
            selected: i === selectedIndex || isSelected(row, i),
            tabStop: node.key === roving.tabStop,
            onFocusRow: () => roving.focused(node.key),
            rowRef: roving.rowRef(node.key),
          },
          i,
        );
      }}
    </VirtualList>
  );
}

export type TreeRowProps = Omit<ListRowLookProps, 'indent' | 'selected'> &
  Omit<
    React.ComponentProps<'div'>,
    'children' | 'ref' | 'title' | 'onClick' | 'onMouseDown' | 'onPointerDown'
  > & {
    ctx: TreeRowContext;
    /** On hover only: the arrows move focus row by row. */
    tooltip?: TooltipContent;
    /** A click: open a file, toggle a folder, select a task. Absent on a row
     *  only its own controls act on. Its keys are the tree's (`onShowRow`,
     *  `onOpenRow`, `onToggle`). */
    onActivate?: (e: React.MouseEvent) => void;
  };

/**
 * A tree's row: `ListRow`'s look (`listRowParts`) on the tree's own
 * element, which holds the tree's semantics (treeitem, level, expanded, the
 * roving tab stop and its focus ring) and the press; its depth's indent and a branch's chevron (unless `leading` takes the slot).
 */
export function TreeRow({
  ctx,
  onActivate,
  tooltip,
  size,
  description,
  dimmed,
  faint,
  changed,
  dragging,
  pressable,
  strong,
  badges,
  leading,
  trailing,
  indentStep,
  className,
  style,
  children,
  ...props
}: TreeRowProps) {
  const { node } = ctx;
  const branch = node.open !== undefined;
  const parts = listRowParts({
    size,
    description,
    dimmed,
    faint,
    changed,
    dragging,
    pressable,
    strong,
    badges,
    trailing,
    indentStep,
    style,
    children,
    selected: ctx.selected,
    indent: node.depth,
    leading: leading ?? (branch ? <FlushChevron open={!!node.open} /> : undefined),
    className: cn(focusRing, className),
  });
  return (
    <Tooltip content={tooltip} hoverOnly>
      <div
        role="treeitem"
        aria-level={node.depth + 1}
        aria-expanded={node.open}
        aria-selected={branch ? undefined : ctx.selected}
        tabIndex={ctx.tabStop ? 0 : -1}
        data-key={node.key}
        {...props}
        {...parts}
        ref={ctx.rowRef}
        onFocus={(e) => e.target === e.currentTarget && ctx.onFocusRow()}
        onClick={onActivate}
      />
    </Tooltip>
  );
}

/** A branch's chevron: points right, turns down as the branch opens, in
 *  step with its rows (`duration-calm`, as `LIST_MOTION_MS`; `ease-calm`).
 *  `TreeRow` draws it; a row with its own chevron button puts it inside. */
export function BranchChevron({ open }: { open: boolean }) {
  return (
    <ChevronRight
      size={14}
      strokeWidth={1.8}
      // Tailwind v4's rotate-* sets `rotate`, which transition-transform lists.
      className={cn(
        'transition-transform duration-calm ease-calm motion-reduce:transition-none',
        open && 'rotate-90',
      )}
    />
  );
}

/** `TreeRow`'s own chevron, its ink on the row's start: lucide's glyph sits
 *  ~3.5px inside its 14px box, so at rest it read as indented past a
 *  same-depth file's name, which starts on the padding. `left` moves
 *  only the ink; the folder's name keeps its place. A chevron centred in its
 *  own button (the left sidebar) keeps the box. */
function FlushChevron({ open }: { open: boolean }) {
  return (
    <span className="relative -left-0.75 flex">
      <BranchChevron open={open} />
    </span>
  );
}

/** A group's heading inside a tree ("Staged · 3", "Favourites"): not an
 *  item, so the keys pass over it (give its row depth -1, not focusable). */
export function TreeHeading({ children }: { children: React.ReactNode }) {
  return (
    <div role="presentation" className="type-subheading px-2.5 pt-2 pb-1">
      {children}
    </div>
  );
}

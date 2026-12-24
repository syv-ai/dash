import { useCallback, useRef, type FocusEvent } from 'react';
import {
  Group,
  Panel,
  Separator,
  useDefaultLayout,
  type GroupProps,
  type LayoutStorage,
  type PanelImperativeHandle,
  type PanelProps,
  type PanelSize,
  type SeparatorProps,
} from 'react-resizable-panels';
import { cn, MOTION_MS, reducedMotion } from '@renderer/lib';

export type { PanelImperativeHandle, PanelSize };

/** How long an animated panel eases: `--motion-slow`, as `[data-animating]`
 *  in index.css takes it. */
const PANEL_EASE_MS = MOTION_MS.slow;
/** The task sidebar's planned motion (narrow ⇄ expanded, closing the editor,
 *  hide ⇄ show), slower and calmer: the panels take it while an ancestor sets
 *  `--panel-ease` to it. */
export const EXPAND_EASE_MS = 1000;

/** The ease's length now (`ms`, the panels' own by default): 0 when the user
 *  prefers reduced motion (the CSS drops the transition then too). Clear an
 *  `animate` flag after this. */
export function panelEaseMs(ms: number = PANEL_EASE_MS): number {
  return reducedMotion() ? 0 : ms;
}

/*
 * Over react-resizable-panels v4, whose sizes it keeps: a number is pixels, a
 * string a percentage ("22%" or "22"). Double-clicking a handle resets its
 * panel to `defaultSize`: give an open size there, and start a panel collapsed
 * by its group's `defaultLayout`. A handle with its own `onDoubleClick` resets
 * the panel itself, and the library doesn't.
 */

type Persisted = {
  autoSaveId: string;
  /** Where the layout persists (the caller's: platform storage, by raw name). */
  storage: LayoutStorage;
  /** When panels mount conditionally: the ids rendered now, so each
   *  combination keeps its own saved layout. */
  panelIds?: string[];
  /** The layout until one is saved, % by panel id; a collapsible panel at 0
   *  is collapsed. Without it, each panel's `defaultSize`. */
  defaultLayout?: GroupProps['defaultLayout'];
};

type ResizablePanelGroupProps = GroupProps &
  (Persisted | { autoSaveId?: undefined; storage?: undefined; panelIds?: undefined });

export function ResizablePanelGroup({
  autoSaveId,
  storage,
  panelIds,
  ...props
}: ResizablePanelGroupProps) {
  return autoSaveId ? (
    <PersistedPanelGroup autoSaveId={autoSaveId} storage={storage} panelIds={panelIds} {...props} />
  ) : (
    <PanelGroupBase {...props} />
  );
}

function PersistedPanelGroup({
  autoSaveId,
  storage,
  panelIds,
  defaultLayout,
  onLayoutChanged,
  ...props
}: GroupProps & Persisted) {
  const saved = useDefaultLayout({ id: autoSaveId, panelIds, storage });
  return (
    <PanelGroupBase
      defaultLayout={saved.defaultLayout ?? defaultLayout}
      onLayoutChanged={(layout, meta) => {
        saved.onLayoutChanged(layout, meta);
        onLayoutChanged?.(layout, meta);
      }}
      {...props}
    />
  );
}

function PanelGroupBase({ className, ...props }: GroupProps) {
  return (
    <Group
      data-slot="resizable-panel-group"
      className={cn('h-full w-full', className)}
      {...props}
    />
  );
}

/** A panel's collapse or expand report. `mount`: the first ResizeObserver
 *  report since the panel mounted, which says how it landed, not that
 *  anything moved it. */
export interface PanelReport {
  mount: boolean;
}

interface ResizablePanelProps extends Omit<PanelProps, 'elementRef'> {
  /** Ease size changes (collapse, expand, imperative resize) while true. */
  animate?: boolean;
  /** Called when the panel becomes collapsed, including on mount. */
  onCollapse?: (report: PanelReport) => void;
  /** Called when the panel stops being collapsed, including on mount. */
  onExpand?: (report: PanelReport) => void;
}

export function ResizablePanel({
  animate = false,
  onCollapse,
  onExpand,
  onResize,
  panelRef,
  ...props
}: ResizablePanelProps) {
  const handle = useRef<PanelImperativeHandle | null>(null);
  const wasCollapsed = useRef<boolean | null>(null);

  const setHandle = useCallback(
    (h: PanelImperativeHandle | null) => {
      handle.current = h;
      if (typeof panelRef === 'function') panelRef(h);
      else if (panelRef) panelRef.current = h;
    },
    [panelRef],
  );

  const handleResize: PanelProps['onResize'] = (size, id, prev) => {
    onResize?.(size, id, prev);
    if (!handle.current) return;
    const collapsed = handle.current.isCollapsed();
    if (collapsed === wasCollapsed.current) return;
    const report = { mount: wasCollapsed.current === null };
    wasCollapsed.current = collapsed;
    if (collapsed) onCollapse?.(report);
    else onExpand?.(report);
  };

  return (
    <Panel
      data-slot="resizable-panel"
      data-animating={animate || undefined}
      panelRef={setHandle}
      onResize={handleResize}
      {...props}
    />
  );
}

/**
 * Gives focus back to what the user was in once the pointer that put it on a
 * handle lets go: the library focuses a handle on pointerdown (so arrow keys
 * can follow a drag) and blurs it after a drag but not after a plain press,
 * which left its hairline on.
 * Keyboard focus (Tab, F6) is `:focus-visible` and stays.
 */
function returnPointerFocus(e: FocusEvent<HTMLDivElement>): void {
  const handle = e.currentTarget;
  if (handle.matches(':focus-visible')) return;
  const previous = e.relatedTarget instanceof HTMLElement ? e.relatedTarget : null;
  const doc = handle.ownerDocument;
  const release = () => {
    doc.removeEventListener('pointerup', release, true);
    doc.removeEventListener('pointercancel', release, true);
    // After a drag the library has already blurred the handle (focus is on
    // the body); after a press without one, the handle still holds it.
    const active = doc.activeElement;
    if (active !== handle && active !== doc.body) return;
    if (previous?.isConnected) previous.focus({ preventScroll: true });
    else handle.blur();
  };
  doc.addEventListener('pointerup', release, true);
  doc.addEventListener('pointercancel', release, true);
}

/**
 * A pointer holds one of the group's own handles, asked as the group hears the
 * press. A handle's own `onPointerDown` misses some: the library takes a press
 * from a little outside the handle's box (`resizeTargetMinimumSize`), on the
 * document, before React's handlers run.
 */
export function handleHeld(group: Element): boolean {
  return group.querySelector(':scope > [data-separator="active"]') !== null;
}

/**
 * A resize handle's look: an invisible 8px hit area straddling the edge (it
 * takes no layout space); a 2px hairline shows on hover, drag and keyboard
 * focus. For any `role="separator"` that says `data-separator`.
 */
export const handleLook = cn(
  'relative z-10 shrink-0 outline-none',
  'after:absolute after:rounded-full after:bg-transparent after:transition-colors after:delay-100',
  'data-[separator=hover]:after:bg-ink-3 data-[separator=active]:after:bg-ink-3 focus-visible:after:bg-ink-3',
  // Between columns (the separator itself is vertical).
  'aria-[orientation=vertical]:-mx-1 aria-[orientation=vertical]:w-2',
  'aria-[orientation=vertical]:after:inset-y-4 aria-[orientation=vertical]:after:left-1/2 aria-[orientation=vertical]:after:w-0.5 aria-[orientation=vertical]:after:-translate-x-1/2',
  // Between rows.
  'aria-[orientation=horizontal]:-my-1 aria-[orientation=horizontal]:h-2',
  'aria-[orientation=horizontal]:after:inset-x-4 aria-[orientation=horizontal]:after:top-1/2 aria-[orientation=horizontal]:after:h-0.5 aria-[orientation=horizontal]:after:-translate-y-1/2',
);

/** A group's handle, in `handleLook`. A drag doesn't leave it focused. */
export function ResizableHandle({
  className,
  onDoubleClick,
  ...props
}: Omit<SeparatorProps, 'elementRef' | 'onFocusCapture'>) {
  return (
    <Separator
      data-slot="resizable-handle"
      // The library sets its own onFocus over any passed in.
      onFocusCapture={returnPointerFocus}
      className={cn(handleLook, className)}
      onDoubleClick={onDoubleClick}
      // The library's reset listens on the document, ahead of React, and also a
      // little outside the handle's box, where `onDoubleClick` hears nothing.
      disableDoubleClick={onDoubleClick !== undefined}
      {...props}
    />
  );
}

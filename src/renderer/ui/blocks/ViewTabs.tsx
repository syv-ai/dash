import * as React from 'react';
import { cn } from '@renderer/lib';
import { Badge, Tabs, Tooltip } from '@renderer/ui/primitives';
import { FolderTab, folderIndicator } from './FolderTab';
import {
  MeasuringRows,
  pillIndicator,
  pillVariants,
  segmentTip,
  type SegmentOption,
  Tab,
  type TabProps,
  TabIndicator,
  useSlideIn,
  useTabActive,
} from '@renderer/ui/components';
import { firstFitting, useFittedDensity, stepTab, useWheelTabSwitch } from '@renderer/ui/hooks';

/** How the row gives way as it narrows: it drops the counts (they move into
 *  the tooltip). Its labels never truncate; the host keeps it at least as
 *  wide as `uncounted` (`onMinWidth`). */
export type ViewTabsDensity = 'full' | 'uncounted';
const measured = ['full', 'uncounted'] as const;
export const fitViewTabs = (available: number, needs: readonly number[]): ViewTabsDensity =>
  firstFitting(available, needs, measured) ?? 'uncounted';

/**
 * The two looks. `folder`: case files (`FolderTab`) on the row's foot, the
 * open one joined to the sheet the host draws under the row (`folderSheet`),
 * the first inset clear of the sheet's 12px rounded corner (a tab sliding
 * onto the corner reads as a glitch, so the inset never gives way). `pill`:
 * `Segmented`'s pills (`pillVariants`), centred in the row, on no sheet.
 */
export type ViewTabsVariant = 'folder' | 'pill';

/**
 * Each look's parts: `indicator`, the selected tab's surface, sliding from
 * tab to tab (`TabIndicator`); `align`, where the tabs sit in the row;
 * `inset`, the room before the first tab (the folder's corner); `count`, the
 * count badge's look: a folder's on the badge's fill, a pill's bare and
 * unpadded, as on the selected pill's tint a fill would sit on a fill.
 */
const LOOK: Record<
  ViewTabsVariant,
  {
    indicator: string;
    align: string;
    inset: string;
    count: { tone: 'neutral' | 'bare'; className?: string };
  }
> = {
  folder: {
    indicator: folderIndicator,
    align: 'h-full items-end',
    inset: 'pl-3',
    count: { tone: 'neutral' },
  },
  pill: {
    indicator: pillIndicator,
    align: 'items-center',
    inset: '',
    count: { tone: 'bare', className: 'px-0' },
  },
};

/** One tab in the variant's look. */
function ViewTab({ variant, className, ...props }: TabProps & { variant: ViewTabsVariant }) {
  const active = useTabActive(props);
  return variant === 'folder' ? (
    <FolderTab className={cn('max-w-none pr-3', className)} {...props} />
  ) : (
    <Tab
      className={cn(
        pillVariants({ size: 'sm', selected: active, indicated: true }),
        'shrink-0 select-none',
        className,
      )}
      {...props}
    />
  );
}

/** One view of a `ViewTabs`. */
export type ViewTabsOption<T> = Pick<SegmentOption<T>, 'value' | 'label' | 'count' | 'countLabel'>;

/** The label, with its count for screen readers while the badge is dropped. */
function Label<T>({ opt, counted }: { opt: ViewTabsOption<T>; counted: boolean }) {
  return (
    <span className="whitespace-nowrap">
      {opt.label}
      {!counted && opt.count != null && <span className="sr-only"> {opt.count}</span>}
    </span>
  );
}

/** The count badge, only where there is one to show: an empty indicator would
 *  still take `Tab`'s gap and push the label off centre. */
function countBadge<T>(opt: ViewTabsOption<T>, counted: boolean, variant: ViewTabsVariant) {
  return counted && opt.count != null ? (
    <Badge size="sm" {...LOOK[variant].count}>
      {opt.count}
    </Badge>
  ) : undefined;
}

/**
 * A view switch: the sidebars' (Files | History | Agent; Tasks | Projects),
 * on `Tabs`: one Tab stop, the arrow keys move focus along the views and
 * Enter or Space switches (a press switches at once). One behaviour in two
 * looks (`variant`). None is selected while `value` names no option; a
 * double click on the selected one is `onReselect`.
 *
 * The selected surface slides from tab to tab (`TabIndicator`), and the
 * view under it slides in from the side of travel when it's wrapped in a
 * `ViewPanel`. A sideways scroll over the tabs (or the panel) steps to the
 * next or previous view, one per gesture (`useWheelTabSwitch`).
 *
 * Its labels always read in full. It takes its full width (counts included)
 * when the row has room and shrinks first when it hasn't, dropping the
 * counts; it never goes below its labels' width (and the folder's inset),
 * which it reports through `onMinWidth` so the host can keep that much room.
 */
export function ViewTabs<T extends string>({
  variant,
  value,
  options,
  onChange,
  onReselect,
  onMinWidth,
  className,
  'aria-label': ariaLabel,
}: {
  variant: ViewTabsVariant;
  value: T;
  options: Array<ViewTabsOption<T>>;
  onChange: (v: T) => void;
  /** A double click on the option that was already selected when the
   *  gesture began. */
  onReselect?: (v: T) => void;
  /** The row's least width (its labels, and the folder's inset; no counts),
   *  in px, once measured. */
  onMinWidth?: (px: number) => void;
  className?: string;
  'aria-label'?: string;
}) {
  const { rootRef, sizerRef, density, needs } = useFittedDensity<ViewTabsDensity>(
    fitViewTabs,
    'full',
    options.length,
    ([, least]) => {
      if (least !== undefined) onMinWidth?.(least);
    },
  );
  const [fullNeed, minNeed] = needs;
  const counted = density !== 'uncounted';
  // Whether the tab pressed first in the current click sequence was the
  // selected one: a double click reselects only then. Read on mousedown,
  // whose `detail` counts the clicks (a pointer event's is 0), before Radix
  // selects on the same press (the tab's own handler runs first).
  const selectedAtPress = React.useRef(false);
  useWheelTabSwitch(rootRef, (step) => {
    const next = stepTab(
      options.map((o) => o.value),
      value,
      step,
    );
    if (next !== undefined) onChange(next);
  });

  return (
    <Tabs
      ref={rootRef}
      value={value}
      onValueChange={(next) => {
        const picked = options.find((o) => o.value === next);
        if (picked) onChange(picked.value);
      }}
      aria-label={ariaLabel}
      // Shrinks ahead of the row's other items (by far the largest factor),
      // from its full width down to its labels'.
      className={cn(
        'relative flex shrink-1000 grow-0 basis-(--full-need) gap-0.5 min-w-(--min-need)',
        LOOK[variant].align,
        LOOK[variant].inset,
        className,
      )}
      style={
        {
          '--full-need': fullNeed == null ? 'auto' : `${fullNeed}px`,
          '--min-need': minNeed == null ? 'auto' : `${minNeed}px`,
        } as React.CSSProperties
      }
    >
      <TabIndicator active={value} className={LOOK[variant].indicator} />
      {options.map((opt) => {
        const tip = segmentTip(opt, counted);
        return (
          <Tooltip key={opt.value} content={tip}>
            <ViewTab
              variant={variant}
              value={opt.value}
              indicator={countBadge(opt, counted, variant)}
              onMouseDown={(e) => {
                if (e.detail <= 1) selectedAtPress.current = opt.value === value;
              }}
              onDoubleClick={
                onReselect &&
                (() => {
                  if (selectedAtPress.current && opt.value === value) onReselect(opt.value);
                })
              }
            >
              <Label opt={opt} counted={counted} />
            </ViewTab>
          </Tooltip>
        );
      })}
      <MeasuringRows sizerRef={sizerRef} densities={measured} className={LOOK[variant].inset}>
        {(d) =>
          options.map((opt) => (
            // A tab measures the same selected or not (its bold label's
            // width is held, a closed folder keeps the outline's sides), so
            // a copy is never selected: switching never re-fits the row.
            <ViewTab
              key={opt.value}
              variant={variant}
              value={opt.value}
              measuring
              indicator={countBadge(opt, d !== 'uncounted', variant)}
            >
              <Label opt={opt} counted={d !== 'uncounted'} />
            </ViewTab>
          ))
        }
      </MeasuringRows>
    </Tabs>
  );
}

/** A `ViewPanel`'s moving part, when a descendant names one (`ViewPanelBody`). */
const PanelBody = React.createContext<((el: HTMLElement | null) => void) | null>(null);

/**
 * The view a `ViewTabs` shows: when `value` changes to another of `order`
 * (the tabs' values, in their order), it slides in a short way from the side
 * of travel and fades in (`useSlideIn`); its content stays mounted. A view
 * whose top is the same on every tab (review mode's PR header) wraps the
 * rest in a `ViewPanelBody`, and only that moves. A host whose views sit in
 * a clipping box (a sheet) clips the slide. A sideways scroll over it steps
 * to the next or previous view, as over the tabs (`useWheelTabSwitch`:
 * content that can scroll that way keeps the gesture).
 */
export function ViewPanel<T extends string>({
  value,
  order,
  onChange,
  className,
  children,
}: {
  value: T;
  order: readonly T[];
  /** The tabs' `onChange`. */
  onChange: (v: T) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const body = React.useRef<HTMLElement | null>(null);
  // What slides: the named body while one is mounted, else the whole panel.
  const moving = React.useMemo<React.RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return body.current ?? ref.current;
      },
    }),
    [],
  );
  const setBody = React.useCallback((el: HTMLElement | null) => {
    body.current = el;
  }, []);
  useSlideIn(moving, value, order);
  useWheelTabSwitch(ref, (step) => {
    const next = stepTab(order, value, step);
    if (next !== undefined) onChange(next);
  });
  return (
    <PanelBody.Provider value={setBody}>
      <div ref={ref} className={className}>
        {children}
      </div>
    </PanelBody.Provider>
  );
}

/** The part of a `ViewPanel`'s view that moves on a switch; what sits above
 *  it stays still. Outside a `ViewPanel` it is a plain box. */
export function ViewPanelBody({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const setBody = React.useContext(PanelBody);
  return (
    <div ref={setBody ?? undefined} className={className}>
      {children}
    </div>
  );
}

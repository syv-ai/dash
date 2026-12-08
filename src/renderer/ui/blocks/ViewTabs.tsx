import * as React from 'react';
import { cn } from '@renderer/lib';
import { Badge, Tabs, Tooltip } from '@renderer/ui/primitives';
import { FolderTab, FolderTabIndicator } from './FolderTab';
import { PillTabIndicator } from './PillTab';
import {
  MeasuringRows,
  segmentTip,
  type SegmentOption,
  Tab,
  type TabProps,
  useSlideIn,
} from '@renderer/ui/components';
import { firstFitting, useFittedDensity, useWheelTabSwitch } from '@renderer/ui/hooks';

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

/** The room before a folder row's first tab, clear of the sheet's 12px
 *  corner: the row's and its measuring copy's, so the fit measures the row. */
const FOLDER_INSET = 'pl-3';

/** A pill's count is bare and unpadded: on the selected pill's tint, a fill
 *  would sit on a fill. */
const COUNT: Record<ViewTabsVariant, { tone: 'neutral' | 'bare'; className?: string }> = {
  folder: { tone: 'neutral' },
  pill: { tone: 'bare', className: 'px-0' },
};

function ViewTab({ variant, className, ...props }: TabProps & { variant: ViewTabsVariant }) {
  return variant === 'folder' ? (
    <FolderTab className={cn('max-w-none pr-3', className)} {...props} />
  ) : (
    <Tab look="pill" className={className} {...props} />
  );
}

/** One view of a `ViewTabs`. */
export type ViewTabsOption<T> = Pick<
  SegmentOption<T>,
  'value' | 'label' | 'count' | 'countLabel' | 'shortcut'
>;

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
    <Badge size="sm" {...COUNT[variant]}>
      {opt.count}
    </Badge>
  ) : undefined;
}

/**
 * A view switch (Files | History | Agent; Tasks | Projects) on `Tabs`: one
 * Tab stop, the arrow keys move focus and Enter or Space switches (a press
 * switches at once). None is selected while `value` names no option. Its
 * labels always read in full: it shrinks first in its row, dropping the
 * counts, never below its labels' width, which it reports through
 * `onMinWidth` so the host can keep that much room.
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
  useWheelTabSwitch(
    rootRef,
    options.map((o) => o.value),
    value,
    onChange,
  );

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
        variant === 'folder' ? ['h-full items-end', FOLDER_INSET] : 'items-center',
        className,
      )}
      style={
        {
          '--full-need': fullNeed == null ? 'auto' : `${fullNeed}px`,
          '--min-need': minNeed == null ? 'auto' : `${minNeed}px`,
        } as React.CSSProperties
      }
    >
      {variant === 'folder' ? (
        <FolderTabIndicator active={value} />
      ) : (
        <PillTabIndicator active={value} />
      )}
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
      <MeasuringRows
        sizerRef={sizerRef}
        densities={measured}
        className={variant === 'folder' ? FOLDER_INSET : undefined}
      >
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

/**
 * The view a `ViewTabs` shows (`order`: the tabs' values, in their order): on
 * a switch it slides in a short way from the side of travel (`useSlideIn`),
 * its content mounted; a host in a clipping box (a sheet) clips the slide. A
 * sideways scroll over it steps views, as over the tabs.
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
  useSlideIn(ref, value, order);
  useWheelTabSwitch(ref, order, value, onChange);
  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}

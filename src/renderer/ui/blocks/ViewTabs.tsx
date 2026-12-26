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

/** The steps the row gives way in as it narrows, widest first, every tab
 *  alike. What a step leaves out moves into the tooltip; no name is ever cut
 *  short. */
const STEPS = ['full', 'uncounted', 'iconsCounted', 'icons'] as const;
export type ViewTabsDensity = (typeof STEPS)[number];
/** The steps of a row whose tabs have no icons. */
const NAMED_STEPS = ['full', 'uncounted'] as const satisfies readonly ViewTabsDensity[];

const SHOWS: Record<ViewTabsDensity, { named: boolean; counted: boolean }> = {
  full: { named: true, counted: true },
  uncounted: { named: true, counted: false },
  iconsCounted: { named: false, counted: true },
  icons: { named: false, counted: false },
};

/** The first of `steps` that fits, else the last: the host keeps the row at
 *  least that wide (`onMinWidth`). */
export const fitViewTabs = (
  available: number,
  needs: readonly number[],
  steps: readonly ViewTabsDensity[] = STEPS,
): ViewTabsDensity => firstFitting(available, needs, steps) ?? steps.at(-1)!;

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

function ViewTab({
  variant,
  named,
  ...props
}: Omit<TabProps, 'className'> & { variant: ViewTabsVariant; named: boolean }) {
  return variant === 'folder' ? (
    <FolderTab className={cn('max-w-none', named ? 'pr-3' : 'min-w-0 px-2')} {...props} />
  ) : (
    <Tab look="pill" className={named ? undefined : 'px-2'} {...props} />
  );
}

/** One view of a `ViewTabs`. */
export type ViewTabsOption<T> = Pick<
  SegmentOption<T>,
  'value' | 'label' | 'icon' | 'count' | 'countLabel' | 'shortcut'
>;

/** The label or its icon; what the step leaves out stays for screen readers. */
function Label<T>({ opt, density }: { opt: ViewTabsOption<T>; density: ViewTabsDensity }) {
  const { named, counted } = SHOWS[density];
  const count = !counted && opt.count != null ? ` ${opt.count}` : null;
  return named ? (
    <span className="whitespace-nowrap">
      {opt.label}
      {count && <span className="sr-only">{count}</span>}
    </span>
  ) : (
    <span className="flex">
      {opt.icon}
      <span className="sr-only">
        {opt.label}
        {count}
      </span>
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

/** The steps a row of `options` has: icons only where every one has its own. */
const stepsOf = <T,>(options: readonly ViewTabsOption<T>[]): readonly ViewTabsDensity[] =>
  options.every((o) => o.icon != null) ? STEPS : NAMED_STEPS;

/** The tabs at `density`, laid out only to be measured. A tab measures the same
 *  selected or not (its bold label's width is held, a closed folder keeps the
 *  outline's sides), so a copy is never selected: switching never re-fits the row. */
function MeasuredTabs<T extends string>({
  variant,
  options,
  density,
}: {
  variant: ViewTabsVariant;
  options: readonly ViewTabsOption<T>[];
  density: ViewTabsDensity;
}) {
  const { named, counted } = SHOWS[density];
  return (
    <>
      {options.map((opt) => (
        <ViewTab
          key={opt.value}
          variant={variant}
          named={named}
          value={opt.value}
          measuring
          indicator={countBadge(opt, counted, variant)}
        >
          <Label opt={opt} density={density} />
        </ViewTab>
      ))}
    </>
  );
}

/** A `ViewTabs` at its last step, laid out only to be measured: what a host
 *  fits something else beside (`TopRow`'s `startLeast`). */
export function ViewTabsLeast<T extends string>({
  variant,
  options,
}: {
  variant: ViewTabsVariant;
  options: readonly ViewTabsOption<T>[];
}) {
  return (
    <div className={cn('flex gap-0.5', variant === 'folder' && FOLDER_INSET)}>
      <MeasuredTabs variant={variant} options={options} density={stepsOf(options).at(-1)!} />
    </div>
  );
}

/**
 * A view switch (Files | History | Agent; Tasks | Projects) on `Tabs`: one
 * Tab stop, the arrow keys move focus and Enter or Space switches (a press
 * switches at once). None is selected while `value` names no option. It
 * shrinks first in its row, a step at a time: it drops the counts, then, where
 * every option has an icon, the names. It never goes under its last step's
 * width, which it reports through `onMinWidth` so the host can keep that much
 * room.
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
  /** The row's least width (its last step's, the folder's inset included), in
   *  px, once measured. */
  onMinWidth?: (px: number) => void;
  className?: string;
  'aria-label'?: string;
}) {
  const steps = stepsOf(options);
  const { rootRef, sizerRef, density, needs } = useFittedDensity<ViewTabsDensity>(
    (available, widths) => fitViewTabs(available, widths, steps),
    'full',
    `${steps.length} ${options.length}`,
    (widths) => {
      const least = widths.at(-1);
      if (least !== undefined) onMinWidth?.(least);
    },
  );
  const fullNeed = needs[0];
  const minNeed = needs.at(-1);
  const { named, counted } = SHOWS[density];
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
      // from its full width down to its last step's.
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
        const tip = segmentTip(opt, counted) ?? (named ? undefined : opt.label);
        return (
          <Tooltip key={opt.value} content={tip}>
            <ViewTab
              variant={variant}
              named={named}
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
              <Label opt={opt} density={density} />
            </ViewTab>
          </Tooltip>
        );
      })}
      <MeasuringRows
        sizerRef={sizerRef}
        densities={steps}
        className={variant === 'folder' ? FOLDER_INSET : undefined}
      >
        {(d) => <MeasuredTabs variant={variant} options={options} density={d} />}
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

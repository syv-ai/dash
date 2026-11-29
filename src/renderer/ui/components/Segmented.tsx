import * as React from 'react';
import { cva } from 'class-variance-authority';
import { cn } from '@renderer/lib';
import {
  Badge,
  focusRing,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  type TooltipContent,
} from '@renderer/ui/primitives';
import { firstFitting, useFittedDensity } from '@renderer/ui/hooks';

/**
 * A pill: one option of a row, the selected one on a select tint, no track or
 * border. `Segmented`'s segments and `ViewTabs`' pill tabs share it.
 */
export const pillVariants = cva(
  cn(
    'flex min-w-0 items-center justify-center rounded-md font-medium transition-colors [&_svg]:shrink-0',
    focusRing,
  ),
  {
    variants: {
      size: { sm: 'h-6 text-sm', md: 'h-7 text-sm' },
      fullWidth: { true: 'flex-1', false: '' },
      tight: { true: 'gap-1 px-1.5', false: 'gap-1.5 px-2.5' },
      selected: { true: 'text-ink', false: 'text-ink-2 hover:text-ink' },
      // The selected tint is a `TabIndicator` (`pillIndicator`) the row
      // slides under its pills, not the pill's own.
      indicated: { true: '', false: '' },
    },
    compoundVariants: [{ selected: true, indicated: false, className: 'bg-select' }],
    defaultVariants: { fullWidth: false, tight: false, selected: false, indicated: false },
  },
);

/** The selected pill's tint as a sliding `TabIndicator`. */
export const pillIndicator = 'rounded-md bg-select';

/**
 * How a row of segments gives way as it narrows, in order: it drops the
 * counts (they move into the tooltip), then tightens its padding, and only
 * then truncates the labels.
 */
export type SegmentDensity = 'full' | 'uncounted' | 'tight' | 'truncated';

/** The measured rows, widest first; `truncated` has none (it always fits). */
const measured = ['full', 'uncounted', 'tight'] as const;

/** The first density whose natural width fits `available`; `needs` holds the
 *  natural widths of `measured`, in that order. */
export function fitDensity(available: number, needs: readonly number[]): SegmentDensity {
  return firstFitting(available, needs, measured) ?? 'truncated';
}

/**
 * A segment's tooltip: its `title`; with a count, a card naming what the
 * count counts (`countLabel`) whether or not the badge shows, or, without a
 * `countLabel`, the count added once the badge is gone.
 */
export function segmentTip(
  opt: { label: string; count?: number; countLabel?: string; title?: string },
  countShown: boolean,
): TooltipContent {
  if (opt.count == null) return opt.title;
  if (opt.countLabel) {
    return {
      title: opt.label,
      body: opt.title,
      rows: [{ label: opt.countLabel, value: opt.count }],
    };
  }
  if (countShown) return opt.title;
  return opt.title ? `${opt.title} (${opt.count})` : `${opt.label}: ${opt.count}`;
}

/** One option of a row of pills: a `Segmented` segment, or (its value,
 *  label and count) a `ViewTabs` view. */
export type SegmentOption<T> = {
  value: T;
  label: string;
  icon?: React.ReactNode;
  count?: number;
  /** What `count` counts ("Unresolved"): the tooltip names it. */
  countLabel?: string;
  /** Greyed out and inert; `title` says why (its tooltip still shows). */
  disabled?: boolean;
  /** Tooltip text. */
  title?: string;
};

/** The option at the index Radix sends (each segment's value is its index:
 *  an option's own may be a number or null); none for one that is off. */
export function segmentAt<T>(
  options: readonly SegmentOption<T>[],
  index: string,
): SegmentOption<T> | undefined {
  const option = options[Number(index)];
  return option?.disabled ? undefined : option;
}

function SegmentBody<T>({ opt, density }: { opt: SegmentOption<T>; density: SegmentDensity }) {
  return (
    <>
      {opt.icon && <span className="flex">{opt.icon}</span>}
      <span className="truncate">{opt.label}</span>
      {opt.count != null &&
        (density === 'full' ? (
          <Badge size="sm">{opt.count}</Badge>
        ) : (
          <span className="sr-only">{opt.count}</span>
        ))}
    </>
  );
}

/**
 * A row's copy at each of `densities`, laid out out of sight for
 * `useFittedDensity` to measure (its `sizerRef`): one `flex w-max` row per
 * density, `className` adding the row's own room (an inset).
 */
export function MeasuringRows<D extends string>({
  sizerRef,
  densities,
  className,
  children,
}: {
  sizerRef: React.Ref<HTMLDivElement>;
  densities: readonly D[];
  className?: string;
  children: (density: D) => React.ReactNode;
}) {
  return (
    <div
      ref={sizerRef}
      aria-hidden
      className="invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
    >
      {densities.map((d) => (
        <div key={d} className={cn('flex w-max gap-0.5', className)}>
          {children(d)}
        </div>
      ))}
    </div>
  );
}

/**
 * Pill tabs: a row of mutually exclusive options, the selected one on a select
 * tint. No track, no border — tone carries it. Use it for view switches
 * (settings tabs, a list's filter) and small option sets. On `ToggleGroup`:
 * one Tab stop, the arrow keys between the options, Space picks; the selected
 * one stays selected when pressed again, and an option that is off keeps its
 * tooltip but can't be picked.
 *
 * Fits its width (`SegmentDensity`): an invisible copy of the row at each
 * density is measured, and the row takes the widest that fits. A container
 * query can't do this — the break points depend on the labels and counts.
 */
export function Segmented<T extends string | number | null>({
  value,
  options,
  onChange,
  fullWidth = true,
  size = 'md',
  'aria-label': ariaLabel,
}: {
  value: T;
  options: Array<SegmentOption<T>>;
  onChange: (v: T) => void;
  fullWidth?: boolean;
  size?: 'sm' | 'md';
  'aria-label'?: string;
}) {
  const { rootRef, sizerRef, density, needs } = useFittedDensity<SegmentDensity>(
    fitDensity,
    'full',
    options.length,
  );
  // The full row's natural width. A hugging row (not `fullWidth`) holds it as
  // its width (capped by `max-w-full`), so the room it reads never depends on
  // the density it picked.
  const fullNeed = needs[0];

  const tight = density === 'tight' || density === 'truncated';
  const selected = options.findIndex((o) => o.value === value);
  return (
    <ToggleGroup
      ref={rootRef}
      value={selected < 0 ? '' : String(selected)}
      onValueChange={(i) => {
        const picked = segmentAt(options, i);
        if (picked) onChange(picked.value);
      }}
      aria-label={ariaLabel}
      className={cn(
        'relative gap-0.5',
        fullWidth ? 'flex w-full' : 'inline-flex max-w-full',
        !fullWidth && fullNeed != null && 'w-(--full-need)',
      )}
      style={
        fullWidth || fullNeed == null
          ? undefined
          : ({ '--full-need': `${fullNeed}px` } as React.CSSProperties)
      }
    >
      {options.map((opt, i) => {
        const tip = segmentTip(opt, density === 'full');
        const segment = (
          <ToggleGroupItem
            key={String(opt.value)}
            value={String(i)}
            aria-disabled={opt.disabled || undefined}
            className={cn(
              pillVariants({ size, fullWidth, tight, selected: i === selected }),
              opt.disabled && 'opacity-40 hover:text-ink-2',
            )}
          >
            <SegmentBody opt={opt} density={density} />
          </ToggleGroupItem>
        );
        // Wrapped whenever a tip can appear, so a density change never
        // remounts (and unfocuses) the button.
        return opt.title || opt.count != null ? (
          <Tooltip key={String(opt.value)} content={tip}>
            {segment}
          </Tooltip>
        ) : (
          segment
        );
      })}
      {/* A full-width row gives each segment an equal share, so it needs
          its widest segment's width times their number: measured as a grid
          of equal columns at its natural width. */}
      <MeasuringRows
        sizerRef={sizerRef}
        densities={measured}
        className={fullWidth ? 'grid grid-flow-col auto-cols-fr' : undefined}
      >
        {(d) =>
          options.map((opt) => (
            <span key={String(opt.value)} className={pillVariants({ size, tight: d === 'tight' })}>
              <SegmentBody opt={opt} density={d} />
            </span>
          ))
        }
      </MeasuringRows>
    </ToggleGroup>
  );
}

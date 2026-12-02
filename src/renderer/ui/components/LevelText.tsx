import * as React from 'react';
import { cn } from '@renderer/lib';
import { clampPercent } from '@renderer/ui/primitives';

/** A level's figure type: `LevelText`, and the reading inside a
 *  `ProgressRing` beside it, so the two read the same size as a row trades
 *  one for the other. */
export const LEVEL_FIGURE = 'text-base font-semibold tabular-nums';

/** A popover's lead figure, the one number it is about (the health popover's
 *  memory): the type scale's largest step, as a figure is a reading, not a
 *  name a type role fits. */
export const LEAD_FIGURE = 'text-xl font-medium tabular-nums text-ink';

/** The figure's sizes: `md` the usage row's and the rail's (`LEVEL_FIGURE`),
 *  `sm` a list row's end, a step under the row's 13px label so the figure
 *  reads as a value beside the name, not a second name. */
const LEVEL_SIZES = {
  md: LEVEL_FIGURE,
  sm: 'text-sm font-semibold tabular-nums',
} as const;

export type LevelSize = keyof typeof LEVEL_SIZES;

/** A level as its reading alone: the ring-less sibling of `ProgressRing`, for
 *  where a ring has no room. */
export function LevelText({
  value,
  color,
  size = 'md',
  'aria-label': ariaLabel,
  children,
  className,
}: {
  /** 0–100; null: no reading. */
  value: number | null;
  /** Any CSS colour (a token, or `usageColor(value)`); none reads in `ink-3`. */
  color?: string;
  /** `md` (default) beside rings and in the rail; `sm` at a list row's end. */
  size?: LevelSize;
  'aria-label': string;
  /** The reading, as it should read. */
  children: React.ReactNode;
  /** Layout only. */
  className?: string;
}) {
  return (
    <span
      role="meter"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(clampPercent(value))}
      className={cn(LEVEL_SIZES[size], color ? 'text-(--level-color)' : 'text-ink-3', className)}
      style={color ? ({ '--level-color': color } as React.CSSProperties) : undefined}
    >
      {children}
    </span>
  );
}

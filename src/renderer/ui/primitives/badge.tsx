import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib';
import { Button } from './button';

/**
 * The badge base. `neutral` is ink on the hover tint, never grey on grey;
 * `warn` is the caution role (a risky setting), never agent state. A count is
 * a `sm` badge, `outline` for a second count beside a filled one.
 */
export const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm tabular-nums [&_svg]:shrink-0',
  {
    variants: {
      tone: {
        neutral: 'bg-hover text-ink',
        bare: 'text-ink-3',
        outline: 'border border-line text-ink',
        needs: 'bg-state-needs/12 text-state-needs',
        fail: 'bg-state-fail/12 text-state-fail',
        work: 'bg-state-work/12 text-state-work',
        idle: 'bg-state-idle/12 text-state-idle',
        link: 'bg-link/12 text-link',
        merged: 'bg-pr-merged/12 text-pr-merged',
        changed: 'text-changed',
        // A colour of the caller's own in `--badge-tint` (a commit graph's
        // lane, a logged exception): its ink on a wash of it.
        tint: 'bg-(--badge-tint)/20 text-(--badge-tint)',
        warn: 'bg-warn/12 text-warn',
        // A draft PR's state: neutral, a step firmer than `neutral`.
        quiet: 'bg-ink-3/15 text-ink-2',
      },
      size: {
        sm: 'h-4.5 px-1.5 text-xs',
        md: 'h-5.5 px-2 text-xs',
        icon: 'size-4.5 justify-center',
        // A mark after a row's name (`RowMark`): an 11px glyph's box, which
        // a count widens with its digits.
        mark: 'h-4 min-w-4 justify-center px-0.5 text-xs',
      },
      // `normal` for a label that reads as a value, not a mark: the token
      // count and the task header's model.
      weight: { medium: 'font-medium', normal: 'font-normal' },
    },
    defaultVariants: { tone: 'neutral', size: 'md', weight: 'medium' },
  },
);

/** No `title`: a tooltip is `Tooltip`'s, never the browser's. */
export type BadgeProps = Omit<React.ComponentProps<'span'>, 'title'> &
  VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, size, weight, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, size, weight }), className)} {...props} />;
}

/** A pressable badge's hover: a tone deepens its own wash; one with none takes the hover tint. */
const PRESSABLE: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'hover:bg-select',
  bare: 'hover:bg-hover',
  outline: 'hover:bg-hover',
  changed: 'hover:bg-hover',
  needs: 'hover:bg-state-needs/20',
  fail: 'hover:bg-state-fail/20',
  work: 'hover:bg-state-work/20',
  idle: 'hover:bg-state-idle/20',
  link: 'hover:bg-link/20',
  merged: 'hover:bg-pr-merged/20',
  warn: 'hover:bg-warn/20',
  quiet: 'hover:bg-ink-3/25',
  tint: 'hover:bg-(--badge-tint)/30',
};

export type BadgeButtonProps = Omit<React.ComponentProps<'button'>, 'title'> &
  VariantProps<typeof badgeVariants>;

/** A badge that is pressed (a popover's trigger, a `Combobox` chip). A colour
 *  of its own (a PR's state) goes on its content, not on the button. */
export function BadgeButton({ className, tone, size, weight, ...props }: BadgeButtonProps) {
  return (
    <Button
      variant="bare"
      className={cn(
        badgeVariants({ tone, size, weight }),
        'transition-colors duration-quick ease-settle',
        PRESSABLE[tone ?? 'neutral'],
        className,
      )}
      {...props}
    />
  );
}

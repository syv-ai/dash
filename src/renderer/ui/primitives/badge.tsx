import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib';
import { focusRing } from './styles';

/**
 * The badge base: a small rounded-sm tag. `neutral` is ink on the hover
 * tint (light text on a faint fill, never grey on grey); the state tones tint
 * by agent state; `bare` has no fill (icon or text marks), `changed` is
 * bare in the changed-file gold (MainRepoBadge); `warn` tints in the
 * caution role (a risky setting, never agent state); `outline` is a
 * hairline ring, the quiet sibling of `neutral` where two counts sit side by
 * side. Padding leaves the text room either side (sm 6px, md 8px).
 * A count is a `sm` badge (`outline` for a second count beside a filled one).
 * `TokenBadge`, `MainRepoBadge` and `PrBadge` build on it.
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
        done: 'bg-state-done/12 text-state-done',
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
        // A bare mark beside a name (MainRepoBadge): the box hugs an 11px glyph.
        'icon-sm': 'size-2.75 justify-center',
      },
      // `normal` for a label that reads as a value, not a mark: the token
      // count and the task header's model (D276).
      weight: { medium: 'font-medium', normal: 'font-normal' },
    },
    defaultVariants: { tone: 'neutral', size: 'md', weight: 'medium' },
  },
);

export type BadgeProps = React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, size, weight, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ tone, size, weight }), className)} {...props} />;
}

/** A pressable badge's hover: a tinted tone deepens its own wash; `neutral`,
 *  on the hover tint already, deepens to the select one; one with no wash
 *  takes the hover tint. */
const PRESSABLE: Record<NonNullable<BadgeProps['tone']>, string> = {
  neutral: 'hover:bg-select',
  bare: 'hover:bg-hover',
  outline: 'hover:bg-hover',
  changed: 'hover:bg-hover',
  needs: 'hover:bg-state-needs/20',
  fail: 'hover:bg-state-fail/20',
  work: 'hover:bg-state-work/20',
  done: 'hover:bg-state-done/20',
  link: 'hover:bg-link/20',
  merged: 'hover:bg-pr-merged/20',
  warn: 'hover:bg-warn/20',
  quiet: 'hover:bg-ink-3/25',
  tint: 'hover:bg-(--badge-tint)/30',
};

export type BadgeButtonProps = React.ComponentProps<'button'> & VariantProps<typeof badgeVariants>;

/** A badge that is pressed: a popover's trigger drawn as its badge (a PR's
 *  number and state), a pick that its press removes (a `Combobox` chip). The
 *  same look as `Badge`, with a neutral tint on hover that says it can be
 *  pressed, and the focus ring. A colour of its own (a PR's state) goes on its
 *  content, not on the button. */
export function BadgeButton({
  className,
  tone,
  size,
  weight,
  type = 'button',
  ...props
}: BadgeButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        badgeVariants({ tone, size, weight }),
        'transition-colors duration-quick ease-settle',
        PRESSABLE[tone ?? 'neutral'],
        focusRing,
        className,
      )}
      {...props}
    />
  );
}

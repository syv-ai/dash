import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib/cn';
import { focusRing, pressedTint } from './styles';
import { Tooltip } from './Tooltip';

/**
 * The button. Variants: primary (the one neutral CTA), secondary (a quiet tint),
 * ghost (bare until hovered), destructive (a fail tint), pill (one action
 * floating over content, a fixed size: the editor's Save). Icon-only actions use
 * `IconButton`, which adds the required tooltip on top of `size="icon"`.
 * shadcn Button API, including `asChild`.
 */
export const buttonVariants = cva(
  cn(
    'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background-color,color,opacity] disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0',
    focusRing,
  ),
  {
    variants: {
      variant: {
        primary: 'bg-btn text-btn-ink hover:opacity-88',
        secondary: 'bg-hover text-ink hover:bg-select',
        ghost: 'text-ink-2 hover:bg-hover hover:text-ink',
        destructive: 'bg-state-fail/12 text-state-fail hover:bg-state-fail/20',
        pill: 'bg-btn/70 text-btn-ink shadow-lg shadow-shade/30 hover:bg-btn/85',
      },
      size: {
        // A count with its icon inside a dense row (a file tree's notes).
        xs: 'h-5 gap-0.5 px-1 text-xs',
        sm: 'h-6.5 px-2.5 text-sm',
        md: 'h-7.5 px-3 text-sm',
        icon: 'size-7.5',
        'icon-sm': 'size-6',
      },
    },
    // A pill keeps its own size whatever `size` says, and doesn't dim or let
    // clicks through to the content under it while disabled: it is disabled
    // while it shows "Saving…" and its saved flash.
    compoundVariants: [
      {
        variant: 'pill',
        class:
          'h-7 px-3 text-xs disabled:pointer-events-auto disabled:cursor-default disabled:opacity-100',
      },
    ],
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonProps = React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    /** Render the child element (a link, a Radix trigger) with the button's styling. */
    asChild?: boolean;
    /** Disabled, and why, in a tooltip on a wrapper (a disabled `<button>`
     *  gets no mouse events, so it couldn't show one itself). */
    disabledReason?: string | null;
    /** A toggle that is on: the select tint and ink, and aria-pressed (the
     *  find bar's Match case). Leave undefined for a plain button. */
    pressed?: boolean;
  };

export function Button({
  className,
  variant,
  size,
  asChild = false,
  type = 'button',
  disabledReason,
  disabled,
  pressed,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  const button = (
    <Comp
      type={asChild ? undefined : type}
      className={cn(buttonVariants({ variant, size }), pressed && pressedTint, className)}
      disabled={disabled || !!disabledReason}
      aria-pressed={pressed}
      {...props}
    />
  );
  if (!disabledReason) return button;
  return (
    <Tooltip content={disabledReason}>
      <span tabIndex={0} className={cn('inline-flex rounded-md', focusRing)}>
        {button}
      </span>
    </Tooltip>
  );
}

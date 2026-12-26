import * as React from 'react';
import { Slot } from 'radix-ui';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@renderer/lib';
import { focusRing, linkClass, pressedTint } from './styles';
import { Tooltip } from './tooltip';

/** Every variant's frame but `bare`'s. */
const CHROME =
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-md font-medium transition-[background-color,color,opacity] disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0';

/**
 * The button. Variants: primary (the one neutral CTA), secondary (a quiet tint),
 * ghost (bare until hovered), destructive (a fail tint), pill (one action
 * floating over content, a fixed size: the editor's Save), chip (a small
 * round toggle on a hairline: a comment's reactions), link (an action inside
 * text, in `TextLink`'s look: `TextLink` without an `href`), bare (the focus
 * ring and nothing else, for a component that draws its own control: a row, a
 * rail's space), figure (a reading that leads somewhere: the hover tint, its
 * size and layout its content's). Icon-only actions use `IconButton`, which adds the required
 * tooltip on top of `size="icon"`. shadcn Button API, including `asChild`.
 */
const buttonVariants = cva(focusRing, {
  variants: {
    variant: {
      primary: cn(CHROME, 'bg-btn text-btn-ink hover:opacity-88'),
      secondary: cn(CHROME, 'bg-hover text-ink hover:bg-select'),
      ghost: cn(CHROME, 'text-ink-2 hover:bg-hover hover:text-ink'),
      destructive: cn(CHROME, 'bg-state-fail/12 text-state-fail hover:bg-state-fail/20'),
      // Its own size, and it doesn't dim or let clicks through to the content
      // under it while disabled: it is disabled while it shows "Saving…" and
      // its saved flash (`data-flash` on it plays it).
      pill: cn(
        CHROME,
        'h-7 px-3 text-xs bg-btn/70 text-btn-ink shadow-lg shadow-shade/30 hover:bg-btn/85 disabled:pointer-events-auto disabled:cursor-default disabled:opacity-100 data-flash:animate-save-flash',
      ),
      // Pressed, it takes `pressedTint` like any toggle, and a darker hairline.
      chip: cn(
        CHROME,
        'h-6 gap-1 rounded-full border border-line px-2 text-xs font-normal tabular-nums text-ink-2 transition-colors hover:bg-hover hover:text-ink aria-pressed:border-ink-3',
      ),
      // A button is an atomic inline box: a long one wraps inside itself
      // (`TextLink`'s `truncate` ellipsizes it instead).
      link: cn(linkClass, 'max-w-full text-left'),
      bare: '',
      figure: 'rounded-md transition-colors hover:bg-hover',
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
  defaultVariants: { variant: 'primary', size: 'md' },
});

/** Variants that own their size: `size` doesn't apply to them. */
const UNSIZED = new Set<ButtonProps['variant']>(['pill', 'chip', 'link', 'bare', 'figure']);

/** No `title`: a tooltip is `Tooltip`'s, never the browser's. */
export type ButtonProps = Omit<React.ComponentProps<'button'>, 'title'> &
  VariantProps<typeof buttonVariants> & {
    /** Render the child element (a link, a Radix trigger) with the button's styling. */
    asChild?: boolean;
    /** Disabled, and why, in a tooltip on a wrapper (a disabled `<button>`
     *  gets no mouse events, so it couldn't show one itself). */
    disabledReason?: string | null;
    /** A toggle that is on (the find bar's Match case); undefined for a plain button. */
    pressed?: boolean;
    /** The action of the `stretch-host` around it (a card's title, a commit
     *  row's subject): a cover beneath the host's content takes a press
     *  anywhere on it, and the host draws its focus (`row-focus`). */
    stretched?: boolean;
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
  stretched,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button';
  const button = (
    <Comp
      type={asChild ? undefined : type}
      className={cn(
        buttonVariants({ variant, size: UNSIZED.has(variant) ? null : size }),
        pressed && pressedTint,
        stretched &&
          'cursor-pointer after:absolute after:inset-0 after:-z-1 focus-visible:outline-none',
        className,
      )}
      disabled={disabled || !!disabledReason}
      aria-pressed={pressed}
      data-stretched={stretched || undefined}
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

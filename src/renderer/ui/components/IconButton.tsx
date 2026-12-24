import * as React from 'react';
import { cn } from '@renderer/lib';
import { Button, pressedTint, Tooltip } from '@renderer/ui/primitives';

interface IconButtonProps extends Omit<React.ComponentProps<'button'>, 'title'> {
  /** Tooltip text, also the accessible name (not a native title, which would double up). */
  title: string;
  /** Its keyboard shortcut's keycaps (`chordKeys`), beside the title in the tooltip. */
  shortcut?: readonly string[];
  /** A line under the title in the tooltip (a path, what it acts on). */
  description?: React.ReactNode;
  /** `ink`: ink at rest too, for an action that shows only on its row's hover
   *  and should read at once (the task card's sleep button); `warn`: an
   *  indicator calling for caution (the health icon past its threshold). */
  variant?: 'default' | 'destructive' | 'muted' | 'ink' | 'warn';
  /** `md` matches `Button size="icon"` (30px); `sm`, 24px, for dense rows. */
  size?: 'sm' | 'md';
  /**
   * Greyed out and inert, its tooltip still shown (a disabled `<button>` gets
   * no mouse events, so its tooltip couldn't say why it is off).
   */
  disabled?: boolean;
  /** A toggle that is on (or the current item in a rail); undefined for a plain button. */
  pressed?: boolean;
  /** How many of something it stands for (the filters set), after its icon; 0
   *  shows none. Its `title` says of what. */
  count?: number;
  children: React.ReactNode;
}

// `muted` is `default`'s look under the name its call sites use.
const variantStyles = {
  default: 'text-icon hover:bg-hover hover:text-ink',
  muted: 'text-icon hover:bg-hover hover:text-ink',
  destructive: 'text-icon hover:bg-state-fail/12 hover:text-state-fail',
  ink: 'text-ink hover:bg-hover hover:text-ink',
  warn: 'text-warn hover:bg-hover hover:text-warn',
} as const;

/** A disabled button's handlers: a click, or the Enter or Space that would
 *  make one, stops at the button, so it never reaches a clickable row or
 *  card the button sits in. */
export const inertHandlers = {
  onClick(e: Pick<React.SyntheticEvent, 'preventDefault' | 'stopPropagation'>) {
    e.preventDefault();
    e.stopPropagation();
  },
  onKeyDown(e: Pick<React.KeyboardEvent, 'key' | 'preventDefault' | 'stopPropagation'>) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
  },
};

const DISABLED = 'opacity-40 hover:bg-transparent hover:text-icon';

/**
 * Icon-only button: `Button size="icon"` plus a required tooltip label, which
 * is also its aria-label. Spreads extra props and its ref onto the button,
 * so it can be the `asChild` target of a Radix trigger (dropdown menu, popover).
 */
export function IconButton({
  onClick,
  onKeyDown,
  title,
  shortcut,
  description,
  variant = 'default',
  size = 'md',
  className,
  disabled = false,
  pressed,
  count = 0,
  children,
  ...rest
}: IconButtonProps) {
  return (
    <Tooltip content={shortcut || description ? { title, shortcut, body: description } : title}>
      {/* Its own pressed tint, not Button's `pressed`: the tint must land
          after the variant's ink to win over it. */}
      <Button
        variant="ghost"
        size={size === 'sm' ? 'icon-sm' : 'icon'}
        aria-label={title}
        onClick={disabled ? inertHandlers.onClick : onClick}
        onKeyDown={disabled ? inertHandlers.onKeyDown : onKeyDown}
        aria-disabled={disabled || undefined}
        aria-pressed={pressed}
        className={cn(
          variantStyles[variant],
          pressed && pressedTint,
          count > 0 && 'w-auto gap-1 px-1.5',
          disabled && DISABLED,
          className,
        )}
        {...rest}
      >
        {children}
        {count > 0 && <span className="text-xs tabular-nums">{count}</span>}
      </Button>
    </Tooltip>
  );
}

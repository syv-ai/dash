import type * as React from 'react';
import { cn } from '@renderer/lib';
import { Button, Kbd, rowFocus } from '@renderer/ui/primitives';

interface OptionButtonProps extends Omit<React.ComponentProps<'button'>, 'children'> {
  /** The key that picks it, before its label; none where the list is too long for one key each. */
  shortcut?: string;
  /** A fact at the row's end ("private · 11h ago"). */
  detail?: React.ReactNode;
  /** The keyboard is on it, though the focus isn't. */
  isCurrent?: boolean;
  children: React.ReactNode;
}

/**
 * One answer to a question, a row the width of its list that the arrows move
 * through: its key, then its label, which may take several lines. Disabled, it keeps focus (`aria-disabled`, as
 * `IconButton`): a question's answers wait a moment before they can be picked.
 */
export function OptionButton({
  shortcut,
  detail,
  isCurrent = false,
  disabled,
  onClick,
  children,
  ...props
}: OptionButtonProps) {
  return (
    <Button
      variant="bare"
      className={cn(
        rowFocus,
        'flex w-full shrink-0 items-baseline gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink transition hover:bg-hover aria-disabled:pointer-events-none aria-disabled:opacity-40',
        isCurrent && 'bg-select',
      )}
      aria-current={isCurrent || undefined}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      {...props}
    >
      {shortcut && <Kbd>{shortcut}</Kbd>}
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
      {detail && <span className="type-caption shrink-0">{detail}</span>}
    </Button>
  );
}

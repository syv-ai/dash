import type * as React from 'react';
import { Button, Kbd } from '@renderer/ui/primitives';

interface OptionButtonProps extends Omit<React.ComponentProps<'button'>, 'children'> {
  /** The key that picks it, beside its label. */
  shortcut: string;
  children: React.ReactNode;
}

/**
 * One answer to a question, the width of its list: its key, then its label,
 * which may take several lines. Disabled, it keeps focus (`aria-disabled`, as
 * `IconButton`): a question's answers wait a moment before they can be picked.
 */
export function OptionButton({
  shortcut,
  disabled,
  onClick,
  children,
  ...props
}: OptionButtonProps) {
  return (
    <Button
      variant="secondary"
      className="h-auto w-full justify-start gap-2.5 py-1.5 text-left whitespace-normal aria-disabled:pointer-events-none aria-disabled:opacity-40"
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
      {...props}
    >
      <Kbd>{shortcut}</Kbd>
      <span className="min-w-0 flex-1 wrap-anywhere">{children}</span>
    </Button>
  );
}

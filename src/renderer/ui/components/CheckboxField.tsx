import type * as React from 'react';
import { cn } from '@renderer/lib';
import { Checkbox, Label } from '@renderer/ui/primitives';

/**
 * A `Checkbox` with its label beside it, for dialogs and forms; the whole
 * label toggles it, and its text brightens on hover.
 */
export function CheckboxField({
  checked,
  onCheckedChange,
  label,
  disabled,
  className,
}: {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  label: React.ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Label
      className={cn(
        'group flex items-center gap-2.5 text-left',
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer',
        className,
      )}
    >
      <Checkbox checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
      <span
        className={cn(
          'text-base text-ink-2 transition-colors',
          !disabled && 'group-hover:text-ink',
        )}
      >
        {label}
      </span>
    </Label>
  );
}

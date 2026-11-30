import { Check, Minus } from 'lucide-react';
import { Checkbox as CheckboxPrimitive } from 'radix-ui';
import { cn } from '@renderer/lib';
import { focusRing } from './styles';

/**
 * The app's one checkbox, on Radix Checkbox: a dash when partly checked (a
 * folder only some of whose files are). Its click doesn't reach the row around
 * it; inside a `Label` the label's text toggles it too. A click always asks for a boolean: from mixed it asks for checked.
 */
export function Checkbox({
  checked,
  onCheckedChange,
  disabled,
  'aria-label': ariaLabel,
}: {
  checked: boolean | 'mixed';
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
  'aria-label'?: string;
}) {
  const Icon = checked === 'mixed' ? Minus : Check;
  return (
    <CheckboxPrimitive.Root
      checked={checked === 'mixed' ? 'indeterminate' : checked}
      onCheckedChange={(next) => onCheckedChange(next === true)}
      onClick={(e) => e.stopPropagation()}
      aria-label={ariaLabel}
      disabled={disabled}
      className={cn(
        boxClass(checked),
        checked === false && 'enabled:hover:border-ink-2',
        'disabled:cursor-not-allowed disabled:opacity-50',
        focusRing,
      )}
    >
      {/* The box's ink, also in a menu row (whose icons default to `icon`). */}
      <CheckboxPrimitive.Indicator asChild>
        <Icon size={10} strokeWidth={3} className="text-current" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

const boxClass = (checked: boolean | 'mixed') =>
  cn(
    'inline-flex size-3.5 shrink-0 items-center justify-center rounded-full border transition-colors',
    // Quieter than a button: a faint ring, a mid-grey fill (`ink-3`).
    checked === false ? 'border-ink-3/60' : 'border-ink-3 bg-ink-3 text-ground',
  );

/** The same box, read-only: an item in rendered text (a Markdown task list),
 *  a picked row in a list, never a control of its own: ticked when done, the
 *  neutral ring when open. Radix's checkbox, disabled, so it says its state
 *  and takes no focus; a press on it is the row's around it. */
export function CheckboxMark({ checked, className }: { checked: boolean; className?: string }) {
  return (
    <CheckboxPrimitive.Root
      checked={checked}
      disabled
      className={cn(boxClass(checked), 'pointer-events-none', className)}
    >
      <CheckboxPrimitive.Indicator asChild>
        <Check size={10} strokeWidth={3} className="text-current" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

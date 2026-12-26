import { useRef } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Button,
  Select,
  Skeleton,
  Tooltip,
  type SelectOption,
  type TooltipContent,
} from '@renderer/ui/primitives';
import { SettingRow } from './Field';
import { OptionPicker, PICKER_WIDTHS, type PickerWidth } from './OptionPicker';

/** A level's reading: its own value, null while it inherits, and what it gets without one. */
export interface LevelValue<T extends string> {
  own: T | null;
  /** `from`: the name of the level that says so ("project"). */
  inherited: { value: T; from: string };
}

/**
 * A setting that several levels can set, as one of them sees it. Each option
 * is there once: while the level sets none, the value it inherits shows as
 * chosen, and any pick, that value too, becomes its own. Reset, there only
 * beside a value of its own, leaves it to the wider levels again.
 */
export function LevelField<T extends string>({
  label,
  'aria-label': name = label,
  icon,
  options,
  level,
  hint,
  width = 'md',
  bare = false,
  onPick,
}: {
  label: string;
  /** The picker's name where another on the page shares the label, or the label is no setting's. */
  'aria-label'?: string;
  icon?: LucideIcon;
  options: readonly SelectOption<T>[];
  /** Undefined while it is read: the picker's place is kept. */
  level: LevelValue<T> | undefined;
  /** What the setting does, behind the ⓘ of its row. */
  hint?: TooltipContent;
  width?: PickerWidth;
  /** The picker alone, as wide as its place, under a heading that names the setting. */
  bare?: boolean;
  /** The new value of its own; null leaves it to the wider levels. */
  onPick: (value: T | null) => void;
}) {
  const picker = useRef<HTMLButtonElement>(null);
  if (!level) {
    if (bare) return <Skeleton className="h-7.5 w-full" />;
    const control = (
      <div className={PICKER_WIDTHS[width]}>
        <Skeleton className="h-7.5 w-full" />
      </div>
    );
    return <SettingRow label={label} hint={hint} control={control} />;
  }
  const { own, inherited } = level;
  const value = own ?? inherited.value;
  const inheritedName = options.find((o) => o.value === inherited.value)?.label ?? inherited.value;
  const onReset = () => {
    // The button goes with the value, and would take the focus along.
    picker.current?.focus();
    onPick(null);
  };
  const reset = own !== null && (
    <Tooltip content={`Back to ${inheritedName}, from the ${inherited.from}`}>
      <Button variant="ghost" size="sm" aria-label={`Reset ${name}`} onClick={onReset}>
        Reset
      </Button>
    </Tooltip>
  );
  if (bare) {
    return (
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1">
          <Select
            ref={picker}
            aria-label={name}
            value={value}
            inherited={own === null}
            options={[...options]}
            onValueChange={onPick}
          />
        </div>
        {reset}
      </div>
    );
  }
  return (
    <OptionPicker
      selectRef={picker}
      label={label}
      aria-label={name}
      icon={icon}
      width={width}
      value={value}
      inherited={own === null}
      options={[...options]}
      hintFor={() => hint ?? ''}
      action={reset}
      onChange={onPick}
    />
  );
}

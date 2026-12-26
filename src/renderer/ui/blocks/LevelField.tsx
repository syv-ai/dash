import type { LucideIcon } from 'lucide-react';
import { Select, type SelectOption, type TooltipContent } from '@renderer/ui/primitives';
import { OptionPicker, type PickerWidth } from './OptionPicker';

/** The first option's value: no value of this level's own. */
const INHERIT = 'inherit';

/**
 * A setting that several levels can set, as one of them sees it: the first
 * option is the value it inherits, with the level that says so ("Work, from
 * the project"), and picking that leaves it to the wider levels again. The
 * widest level inherits none and has only the values.
 */
export function LevelField<T extends string>({
  label,
  icon,
  options,
  own,
  inherited,
  hint,
  width,
  bare = false,
  onPick,
}: {
  label: string;
  icon?: LucideIcon;
  options: readonly SelectOption<T>[];
  /** This level's own value; null while it inherits. */
  own: T | null;
  /** What it gets without one, and the name of the level that says so; left out at the widest level. */
  inherited?: { value: T; from: string };
  /** What the setting does, behind the ⓘ of its row. */
  hint?: TooltipContent;
  width?: PickerWidth;
  /** The picker alone, as wide as its place, under a heading that names the setting. */
  bare?: boolean;
  /** The new value of its own; null leaves it to the wider levels. */
  onPick: (value: T | null) => void;
}) {
  const nameOf = (value: T) => options.find((o) => o.value === value)?.label ?? value;
  const shown: SelectOption<T | typeof INHERIT>[] = [...options];
  if (inherited) {
    const label = `${nameOf(inherited.value)}, from the ${inherited.from}`;
    shown.unshift({ value: INHERIT, label });
  }
  const value = own ?? INHERIT;
  const pick = (picked: T | typeof INHERIT) => onPick(picked === INHERIT ? null : (picked as T));
  if (bare) {
    return <Select aria-label={label} value={value} options={shown} onValueChange={pick} />;
  }
  return (
    <OptionPicker
      label={label}
      icon={icon}
      width={width}
      value={value}
      options={shown}
      hintFor={() => hint ?? ''}
      onChange={pick}
    />
  );
}

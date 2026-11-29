import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Select, type SelectOption, type TooltipContent } from '@renderer/ui/primitives';
import { SettingRow } from './Field';

/** The select's width: `md` lines up with the settings dialogs' fields; `sm`
 *  leaves the name room in a narrow column (New task). */
const WIDTHS = { sm: 'w-48', md: 'w-56' } as const;
export type PickerWidth = keyof typeof WIDTHS;

/**
 * One setting picked from a few options (a task's model, permission mode,
 * effort, agent): a `SettingRow` named `label`, the `Select` at its end. The
 * ⓘ describes the chosen option (`hintFor`), so it follows the pick; `note`
 * is the line that must stay in view.
 */
export function OptionPicker<T extends string>({
  label,
  icon,
  value,
  options,
  hintFor,
  note,
  width = 'md',
  onChange,
}: {
  /** The row's name and the select's accessible name. */
  label: string;
  /** The icon of every option that brings none of its own. */
  icon?: LucideIcon;
  value: T;
  options: SelectOption<T>[];
  hintFor: (value: T) => TooltipContent;
  note?: React.ReactNode;
  width?: PickerWidth;
  onChange: (value: T) => void;
}) {
  const shown = icon ? options.map((o) => (o.icon ? o : { ...o, icon })) : options;
  return (
    <SettingRow
      label={label}
      hint={hintFor(value)}
      note={note}
      control={
        <div className={WIDTHS[width]}>
          <Select<T> aria-label={label} value={value} onValueChange={onChange} options={shown} />
        </div>
      }
    />
  );
}

import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Select, type SelectOption, type TooltipContent } from '@renderer/ui/primitives';
import { SettingRow } from './Field';

/** The select's width: `md` lines up with the settings dialogs' fields; `sm`
 *  leaves the name room in a narrow column (New task). */
const WIDTHS = { sm: 'w-48', md: 'w-56' } as const;
export type PickerWidth = keyof typeof WIDTHS;

/** One setting picked from a few options (a task's model, permission mode,
 *  effort, agent). The ⓘ describes the chosen option (`hintFor`), so it
 *  follows the pick. */
export function OptionPicker<T extends string>({
  label,
  icon,
  value,
  options,
  hintFor,
  note,
  width = 'md',
  onChange,
  'aria-label': name = label,
}: {
  /** The row's name and, unless `aria-label` says otherwise, the select's accessible name. */
  label: string;
  /** The icon of every option that brings none of its own. */
  icon?: LucideIcon;
  value: T;
  options: SelectOption<T>[];
  hintFor: (value: T) => TooltipContent;
  note?: React.ReactNode;
  width?: PickerWidth;
  onChange: (value: T) => void;
  /** The select's name where another picker on the page shares the label: it
   *  says whose the setting is, the label in it. */
  'aria-label'?: string;
}) {
  const shown = icon ? options.map((o) => (o.icon ? o : { ...o, icon })) : options;
  return (
    <SettingRow
      label={label}
      hint={hintFor(value)}
      note={note}
      control={
        <div className={WIDTHS[width]}>
          <Select<T> aria-label={name} value={value} onValueChange={onChange} options={shown} />
        </div>
      }
    />
  );
}

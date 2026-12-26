import * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import { Select, type SelectOption, type TooltipContent } from '@renderer/ui/primitives';
import { SettingRow } from './Field';

/** The select's width: `md` lines up with the settings dialogs' fields; `sm`
 *  leaves the name room in a narrow column (New task). */
export const PICKER_WIDTHS = { sm: 'w-48', md: 'w-56' } as const;
export type PickerWidth = keyof typeof PICKER_WIDTHS;

/** One setting picked from a few options (a task's model, permission mode,
 *  effort, agent). The ⓘ describes the chosen option (`hintFor`), so it
 *  follows the pick. */
export function OptionPicker<T extends string>({
  selectRef,
  label,
  icon,
  value,
  inherited,
  options,
  hintFor,
  note,
  action,
  width = 'md',
  onChange,
  'aria-label': name = label,
}: {
  selectRef?: React.Ref<HTMLButtonElement>;
  /** The row's name and, unless `aria-label` says otherwise, the select's accessible name. */
  label: string;
  /** The icon of every option that brings none of its own. */
  icon?: LucideIcon;
  value: T;
  /** The value is a wider level's (`Select`). */
  inherited?: boolean;
  options: SelectOption<T>[];
  hintFor: (value: T) => TooltipContent;
  note?: React.ReactNode;
  /** Before the select, which stays where it is as this comes and goes. */
  action?: React.ReactNode;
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
        <div className="flex items-center gap-1">
          {action}
          <div className={PICKER_WIDTHS[width]}>
            <Select<T>
              ref={selectRef}
              aria-label={name}
              value={value}
              inherited={inherited}
              onValueChange={onChange}
              options={shown}
            />
          </div>
        </div>
      }
    />
  );
}

import { useId } from 'react';
import { cn } from '@renderer/lib';
import { Label, Switch, Tooltip } from '@renderer/ui/primitives';

/** A Files top row's "All files" switch: off, the tree lists the changed
 *  files alone; on, every file with them (Files, review mode's Files). On,
 *  its label steps up from the row's caption to a subheading (semibold,
 *  ink-2), so the row says the tree is showing everything. */
export function AllFilesSwitch({
  checked,
  shortcut,
  onChange,
}: {
  checked: boolean;
  /** Keycaps of the chord that flips it, where one does. */
  shortcut?: readonly string[];
  onChange: (allFiles: boolean) => void;
}) {
  const id = useId();
  const title = 'List every file, not just the changed ones';
  return (
    <Tooltip content={shortcut ? { title, shortcut } : title}>
      <Label
        htmlFor={id}
        className={cn('flex cursor-pointer items-center gap-1.5', checked && 'type-subheading')}
      >
        All files
        <Switch id={id} size="sm" checked={checked} onCheckedChange={onChange} />
      </Label>
    </Tooltip>
  );
}

import * as React from 'react';
import { FolderOpen } from 'lucide-react';
import { cn } from '@renderer/lib';
import { IconButton } from '@renderer/ui/components';
import { Input } from '@renderer/ui/primitives';

/**
 * A text field for a folder path with a folder picker at its end. Typing and
 * pasting work as in any `Input`; the picker's choice replaces the value
 * through `onValueChange`. The caller brings the picker (`pickFolder`, the
 * platform's native one): a primitive does not reach main (D89, D94).
 */
export function PathInput({
  value,
  onValueChange,
  pickFolder,
  pickerTitle = 'Choose a folder…',
  className,
  ...props
}: Omit<React.ComponentProps<typeof Input>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
  /** Opens the picker; resolves with the folder chosen, or null. */
  pickFolder: () => Promise<string | null>;
  pickerTitle?: string;
}) {
  async function pick() {
    const folder = await pickFolder();
    if (folder) onValueChange(folder);
  }
  return (
    <div className={cn('relative flex min-w-0 items-center', className)}>
      <Input
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        className="pr-9"
        {...props}
      />
      <IconButton
        size="sm"
        title={pickerTitle}
        onClick={() => void pick()}
        className="absolute right-0.5"
      >
        <FolderOpen size={14} strokeWidth={1.8} />
      </IconButton>
    </div>
  );
}

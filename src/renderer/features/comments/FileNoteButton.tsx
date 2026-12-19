import { MessageSquarePlus } from 'lucide-react';
import { IconButton } from '@renderer/ui/components';
import { useChordKeys } from '@renderer/state/keyboard';
import { NOTE_FILE } from './commands';

/** The editor header's Note on this file: the composer above the first line.
 *  `onNote` absent (comments off, the code not shown), it is off. */
export function FileNoteButton({ onNote }: { onNote: (() => void) | undefined }) {
  const keys = useChordKeys(NOTE_FILE);
  return (
    <IconButton
      size="sm"
      title="Note on this file"
      shortcut={keys}
      disabled={!onNote}
      onClick={onNote}
    >
      <MessageSquarePlus size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

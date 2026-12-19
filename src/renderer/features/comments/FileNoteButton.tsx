import { MessageSquarePlus } from 'lucide-react';
import type { DiffCommentKind } from '@shared/diffComments';
import { IconButton } from '@renderer/ui/components';
import { useChordKeys } from '@renderer/state/keyboard';
import { NOTE_FILE } from './commands';

const TITLES: Record<DiffCommentKind, string> = {
  note: 'Note on this file',
  comment: 'Comment on this file',
};

/** The editor header's Note on this file: the composer above the first line,
 *  named for the kind a new one is (`kind`). `onNote` absent (comments off,
 *  the code not shown), it is off. */
export function FileNoteButton({
  onNote,
  kind,
}: {
  onNote: (() => void) | undefined;
  kind: DiffCommentKind;
}) {
  const keys = useChordKeys(NOTE_FILE);
  return (
    <IconButton size="sm" title={TITLES[kind]} shortcut={keys} disabled={!onNote} onClick={onNote}>
      <MessageSquarePlus size={14} strokeWidth={1.8} />
    </IconButton>
  );
}

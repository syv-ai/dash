import type { Command } from '@renderer/state/keyboard';

/** A note on the cursor's lines: the composer, or the menu of the note already there. */
export const NOTE_HERE = 'note.here';
/** A note on the open file as a whole: the composer above its first line. */
export const NOTE_FILE = 'note.file';
/** The notes tray, its Send all focused. */
export const NOTES_SEND = 'notes.send';

/** The editor pane answers ⌘. (the comments on its widget); the tray's view answers Send notes. */
export const commentCommands: readonly Command[] = [
  {
    id: NOTE_HERE,
    label: 'Note on these lines',
    category: 'Notes',
    keys: { darwin: ['Meta+.'], other: ['Ctrl+.'] },
    panes: ['editor'],
  },
  // No default chord: the header's button and the context menu reach it.
  { id: NOTE_FILE, label: 'Note on this file', category: 'Notes', panes: ['editor'] },
  { id: NOTES_SEND, label: 'Send notes…', category: 'Notes' },
];

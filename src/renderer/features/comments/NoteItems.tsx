import { CommandItem } from '@renderer/ui/primitives';
import { KIND_ICON } from './kindIcon';
import { noteListing, type NoteStop } from './notesOnScreen';

/** Notes as a command list's rows: the kind's icon, the text's first line over its file and line, a sent one dimmed. */
export function NoteItems({
  notes,
  onPick,
}: {
  notes: readonly NoteStop[];
  onPick: (stop: NoteStop) => void;
}) {
  return notes.map((stop) => {
    const { place, text } = noteListing(stop);
    const Icon = KIND_ICON[stop.note.kind];
    return (
      <CommandItem
        key={stop.id}
        value={stop.id}
        dimmed={stop.note.sent}
        description={place}
        onSelect={() => onPick(stop)}
      >
        <Icon size={14} strokeWidth={1.8} />
        <span className="min-w-0 flex-1 truncate">{text}</span>
      </CommandItem>
    );
  });
}

import { useState } from 'react';
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
  Keys,
  Modal,
  useModalLeave,
} from '@renderer/ui/primitives';
import { notesOnScreen, type NoteStop } from '@renderer/features/comments';
import { NoteItems } from '@renderer/features/comments/views';
import { focus } from '@renderer/state/keyboard';
import {
  GO_TO_NOTES,
  goToClosed,
  goToClosing,
  goToRows,
  pickedBy,
  showGoToNotes,
  showGoToPlaces,
  useGoTo,
  type GoToRow,
  type GoToStep,
} from './goToPlaces';
import { runChosen } from './paletteRows';

/** ⌘E while it is open: the places of the active task, each a letter away, or the notes of its view. */
export function GoToHost() {
  const open = useGoTo((s) => s.open);
  const box = useGoTo((s) => s.box);
  if (!open) return null;
  return (
    <Modal
      key={box}
      onClosing={() => goToClosing(box)}
      onClose={() => goToClosed(box)}
      size="w-64"
      aria-label="Go to"
    >
      <GoToList />
    </Modal>
  );
}

function GoToList() {
  // Read before the box takes focus: the pane a pick acts from, and what
  // there is to go to from it.
  const [origin] = useState(() => {
    const from = focus.pane()?.id ?? null;
    return { from, rows: goToRows(from) };
  });
  const leave = useModalLeave();
  const step = useGoTo((s) => s.step);
  // The notes as the step to them found them, and the active row: the first
  // note on the way in, Notes again on the way back.
  const [shown, setShown] = useState<{ step: GoToStep | null; notes: NoteStop[] }>({
    step: null,
    notes: [],
  });
  const [active, setActive] = useState('');
  if (shown.step !== step) {
    const notes = step === 'notes' ? notesOnScreen.list() : shown.notes;
    setShown({ step, notes });
    setActive(step === 'notes' ? (notes[0]?.id ?? '') : shown.step ? GO_TO_NOTES : '');
  }
  // A greyed place's letter shakes its row: which one, and how many times.
  const [refused, setRefused] = useState({ command: '', times: 0 });
  const pick = (row: GoToRow) =>
    row.command === GO_TO_NOTES ? showGoToNotes() : runChosen(row.command, origin.from, leave);
  return (
    <Command
      autoFocus
      loop
      shouldFilter={false}
      value={active}
      onValueChange={setActive}
      // The notes step's Escape steps back, so the box doesn't close on it.
      data-owns-escape={step === 'notes'}
      onKeyDown={(e) => {
        if (step === 'notes') {
          if (e.key !== 'Escape') return;
          e.preventDefault();
          showGoToPlaces();
          return;
        }
        const row = pickedBy(origin.rows, e);
        if (!row) return;
        e.preventDefault();
        if (row.available) pick(row);
        else setRefused((r) => ({ command: row.command, times: r.times + 1 }));
      }}
    >
      <CommandList palette>
        {step === 'notes' ? (
          <CommandGroup heading="Notes">
            <NoteItems
              notes={shown.notes}
              onPick={(stop) => leave(() => notesOnScreen.open(stop.note))}
            />
          </CommandGroup>
        ) : (
          <CommandGroup heading="Go to">
            {origin.rows.map((row) => (
              <CommandItem
                key={row.command}
                value={row.command}
                disabled={!row.available}
                nudge={refused.command === row.command ? refused.times : 0}
                onSelect={() => pick(row)}
              >
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                <Keys keys={[row.letter.toUpperCase()]} />
              </CommandItem>
            ))}
          </CommandGroup>
        )}
      </CommandList>
    </Command>
  );
}

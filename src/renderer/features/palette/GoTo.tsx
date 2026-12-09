import { useState } from 'react';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandItem,
  CommandList,
  Keys,
  Modal,
  useModalLeave,
} from '@renderer/ui/primitives';
import { focus } from '@renderer/state/keyboard';
import {
  goToClosed,
  goToClosing,
  goToRows,
  pickedBy,
  useGoTo,
  type GoToTarget,
} from './goToPlaces';
import { runChosen } from './paletteRows';

/** ⌘E while it is open: the places of the active task, each a letter away. */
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
  const pick = (row: GoToTarget) => runChosen(row.command, origin.from, leave);
  return (
    <Command
      autoFocus
      loop
      shouldFilter={false}
      onKeyDown={(e) => {
        const row = pickedBy(origin.rows, e);
        if (!row) return;
        e.preventDefault();
        pick(row);
      }}
    >
      <CommandList palette>
        <CommandEmpty>Nothing to go to</CommandEmpty>
        <CommandGroup heading="Go to">
          {origin.rows.map((row) => (
            <CommandItem key={row.command} value={row.command} onSelect={() => pick(row)}>
              <span className="min-w-0 flex-1 truncate">{row.label}</span>
              <Keys keys={[row.letter.toUpperCase()]} />
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

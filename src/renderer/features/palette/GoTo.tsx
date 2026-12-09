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
import { focus } from '@renderer/state/keyboard';
import { goToClosed, goToClosing, goToRows, pickedBy, useGoTo, type GoToRow } from './goToPlaces';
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
  // A greyed place's letter shakes its row: which one, and how many times.
  const [refused, setRefused] = useState({ command: '', times: 0 });
  const pick = (row: GoToRow) => runChosen(row.command, origin.from, leave);
  return (
    <Command
      autoFocus
      loop
      shouldFilter={false}
      onKeyDown={(e) => {
        const row = pickedBy(origin.rows, e);
        if (!row) return;
        e.preventDefault();
        if (row.available) pick(row);
        else setRefused((r) => ({ command: row.command, times: r.times + 1 }));
      }}
    >
      <CommandList palette>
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
      </CommandList>
    </Command>
  );
}

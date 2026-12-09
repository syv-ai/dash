import { create } from 'zustand';
import { commands } from '@renderer/state/keyboard';

/** A place Go to… reaches: the letter that picks it, and the command that shows and focuses it. */
export interface GoToTarget {
  label: string;
  letter: string;
  command: string;
}

/** Every place, in the box's order; each is listed only while its command has something to act on. */
const TARGETS: readonly GoToTarget[] = [
  { label: 'Terminal', letter: 't', command: 'pane.agent' },
  { label: 'Editor', letter: 'e', command: 'editor.focus' },
  { label: 'Files', letter: 'f', command: 'view.files' },
  { label: 'Changes', letter: 'c', command: 'view.changes' },
  { label: 'History', letter: 'h', command: 'view.history' },
  { label: 'Agent', letter: 'a', command: 'view.agent' },
  { label: 'PRs', letter: 'p', command: 'view.prs' },
  { label: 'Details', letter: 'd', command: 'view.details' },
  { label: 'Shell', letter: 's', command: 'pane.shell' },
];

/** The places there are for the active task, from the pane focused as the box opens (null: none). */
export function goToRows(from: string | null): GoToTarget[] {
  return TARGETS.filter((t) => commands.handler(t.command, from) !== null);
}

/** The row a key picks: its letter, pressed with no modifier but Shift. */
export function pickedBy(
  rows: readonly GoToTarget[],
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>,
): GoToTarget | undefined {
  if (e.metaKey || e.ctrlKey || e.altKey) return undefined;
  return rows.find((r) => r.letter === e.key.toLowerCase());
}

/** The Go to… box: `box` counts the boxes opened, so one opened while the last fades is a new one. */
export const useGoTo = create<{ open: boolean; closing: boolean; box: number }>(() => ({
  open: false,
  closing: false,
  box: 0,
}));

/** Close the open box, as ⌘K closes the palette; open one otherwise, a fading one replaced by a new one. */
export function toggleGoTo(): void {
  useGoTo.setState((s) =>
    s.open && !s.closing
      ? { open: false, closing: false }
      : { open: true, closing: false, box: s.box + 1 },
  );
}

/** The box `box` began its exit. */
export function goToClosing(box: number): void {
  useGoTo.setState((s) => (s.box === box ? { closing: true } : s));
}

/** The box `box` is gone, unless a new one replaced it. */
export function goToClosed(box: number): void {
  useGoTo.setState((s) => (s.box === box ? { open: false, closing: false } : s));
}

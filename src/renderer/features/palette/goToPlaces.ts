import { create } from 'zustand';
import { commands } from '@renderer/state/keyboard';

/** A place Go to… reaches: the letter that picks it, and the command that shows and focuses it. */
export interface GoToTarget {
  label: string;
  letter: string;
  command: string;
}

/** A place as the box lists it: `available` while its command has something to act on now. */
export interface GoToRow extends GoToTarget {
  available: boolean;
}

/** Go to…'s second step: the view's notes, Notes picked or the command run from the palette. */
export const GO_TO_NOTES = 'notes.goTo';

/** Every place, in the box's order. */
const TARGETS: readonly GoToTarget[] = [
  { label: 'Terminal', letter: 't', command: 'pane.agent' },
  { label: 'Editor', letter: 'e', command: 'editor.focus' },
  { label: 'Notes', letter: 'n', command: GO_TO_NOTES },
  { label: 'Files', letter: 'f', command: 'view.files' },
  { label: 'Changes', letter: 'c', command: 'view.changes' },
  { label: 'History', letter: 'h', command: 'view.history' },
  { label: 'Agent', letter: 'a', command: 'view.agent' },
  { label: 'Issues', letter: 'i', command: 'view.issues' },
  { label: 'PRs', letter: 'p', command: 'view.prs' },
  { label: 'Details', letter: 'd', command: 'view.details' },
  { label: 'Shell', letter: 's', command: 'pane.shell' },
];

/** Every place, each available or not for the active task, from the pane focused as the box opens (null: none). */
export function goToRows(from: string | null): GoToRow[] {
  return TARGETS.map((t) => ({ ...t, available: commands.handler(t.command, from) !== null }));
}

/** The row a key picks, available or not: its letter, pressed with no modifier but Shift. */
export function pickedBy(
  rows: readonly GoToRow[],
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>,
): GoToRow | undefined {
  if (e.metaKey || e.ctrlKey || e.altKey) return undefined;
  return rows.find((r) => r.letter === e.key.toLowerCase());
}

/** What the box lists: the places, or the view's notes. */
export type GoToStep = 'places' | 'notes';

/** The Go to… box: `box` counts the boxes opened, so one opened while the last fades is a new one. */
export const useGoTo = create<{ open: boolean; closing: boolean; box: number; step: GoToStep }>(
  () => ({ open: false, closing: false, box: 0, step: 'places' }),
);

const shown = (s: { open: boolean; closing: boolean }) => s.open && !s.closing;

/** Close the open box, as ⌘K closes the palette; open one at its places otherwise, a fading one replaced by a new one. */
export function toggleGoTo(): void {
  useGoTo.setState((s) =>
    shown(s)
      ? { open: false, closing: false }
      : { open: true, closing: false, box: s.box + 1, step: 'places' },
  );
}

/** Turn the open box to its notes, or open one on them. */
export function showGoToNotes(): void {
  useGoTo.setState((s) =>
    shown(s) ? { step: 'notes' } : { open: true, closing: false, box: s.box + 1, step: 'notes' },
  );
}

/** Back from the notes to the places. */
export function showGoToPlaces(): void {
  useGoTo.setState({ step: 'places' });
}

/** The box `box` began its exit. */
export function goToClosing(box: number): void {
  useGoTo.setState((s) => (s.box === box ? { closing: true } : s));
}

/** The box `box` is gone, unless a new one replaced it. */
export function goToClosed(box: number): void {
  useGoTo.setState((s) => (s.box === box ? { open: false, closing: false } : s));
}

import type { PaletteMode } from '@renderer/state/ui';
import { chordsOf, commands, type Command } from '@renderer/state/keyboard';
import { chordKeys } from '@renderer/lib';

/** What the box shows for what is typed: `>` runs a command whatever it opened in. */
export function paletteMode(opened: PaletteMode, text: string): PaletteMode {
  if (text.startsWith('>')) return 'commands';
  return opened === 'files' ? 'files' : 'tasks';
}

/** What is typed, without the mode's prefix. */
export function searchOf(text: string): string {
  return (text.startsWith('>') ? text.slice(1) : text).trim().toLowerCase();
}

/** cmdk's filter: a substring of a row's keywords (a task's name and project,
 *  a command's label, category and keywords), never its value, an id a fuzzy match
 *  would otherwise hit. */
export function matchKeywords(_value: string, text: string, keywords?: string[]): number {
  const needle = searchOf(text);
  return !needle || keywords?.some((k) => k.toLowerCase().includes(needle)) ? 1 : 0;
}

/** A command as the box lists it: its first chord's keycaps, if it has one. */
export interface CommandRow {
  id: string;
  label: string;
  category: string;
  /** What it is found by, its label and category among them. */
  keywords: string[];
  keys: readonly string[] | null;
}

/** The box's own commands: its modes are a prefix or a chord away, and one
 *  run from inside it would close the box it is meant to turn. */
const OWN = 'palette.';

/** Every listed command active in `from` (the pane focused as the box opened;
 *  null: none), in registration order. */
export function commandRows(list: readonly Command[], from: string | null): CommandRow[] {
  return list
    .filter((c) => c.listed !== false && !c.id.startsWith(OWN))
    .filter((c) => commands.handler(c.id, from) !== null)
    .map((c) => {
      const chord = chordsOf(c.id)[0];
      return {
        id: c.id,
        label: c.label,
        category: c.category,
        keywords: [c.label, c.category, ...(c.keywords ?? [])],
        keys: chord ? chordKeys(chord) : null,
      };
    });
}

/** Closes the box, gives focus back to what had it, then runs `then` (`useModalLeave`). */
export type Leave = (then: () => void) => void;

/** Run the chosen command `id` in `from` once the box has given focus back:
 *  a move reads where focus is, and a command that moves focus keeps it. */
export function runChosen(id: string, from: string | null, leave: Leave): void {
  leave(() => commands.run(id, from));
}

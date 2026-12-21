import { chord, type Chord } from '@shared/keyChord';
import { chordKeys, os, type Os } from '@renderer/lib';
import { useShallow } from 'zustand/react/shallow';
import { useSettings } from '@renderer/state/settings';
import { commands, useCommands, type Command } from './commands';

// Every key press reads every command's chords; a spec is parsed once.
const parsed = new Map<string, Chord>();
const parse = (spec: string): Chord => {
  const known = parsed.get(spec);
  if (known) return known;
  const c = chord(spec);
  parsed.set(spec, c);
  return c;
};

/** A command's default chords on `on`, in written form. */
export function defaultKeys(command: Command, on: Os = os): readonly string[] {
  return (on === 'darwin' ? command.keys?.darwin : command.keys?.other) ?? [];
}

/** A command's chords on `on`: the user's override, else its default there. */
export function chordsOf(id: string, on: Os = os): readonly Chord[] {
  const command = commands.get(id);
  const specs = useSettings.getState().keybindings[id] ?? (command ? defaultKeys(command, on) : []);
  return specs.map(parse);
}

/** A command's first chord, the one a tooltip shows; re-renders on a rebinding. */
export function useChord(id: string): Chord | undefined {
  // Subscribed so a rebinding or a late registration redraws; chordsOf reads both.
  useSettings((s) => s.keybindings[id]);
  useCommands();
  return chordsOf(id)[0];
}

/** A command's first chord as keycaps, for a control's tooltip; undefined while it has none. */
export function useChordKeys(id: string): readonly string[] | undefined {
  const first = useChord(id);
  return first && chordKeys(first);
}

/** Each command's first chord as keycaps, in `ids`' order; undefined for one that has none.
 *  For a list of controls: hooks can't be called in a loop. */
export function useChordKeysOf(ids: readonly string[]): readonly (readonly string[] | undefined)[] {
  // Subscribed so a rebinding or a late registration redraws; chordsOf reads both.
  useSettings(useShallow((s) => ids.map((id) => s.keybindings[id])));
  useCommands();
  return ids.map((id) => {
    const first = chordsOf(id)[0];
    return first && chordKeys(first);
  });
}

/** Whether two commands can be active in one pane; no `panes` is every pane. */
const sharePane = (a: Command, b: Command): boolean =>
  !a.panes || !b.panes || a.panes.some((kind) => b.panes!.includes(kind));

/**
 * The commands a key would reach more than one of: each id with the ids it
 * shares a chord with under an overlapping pane condition, in `list`'s order.
 * Where both apply, the first registered takes the key.
 */
export function conflicts(
  list: readonly Command[],
  chordOf: (id: string) => readonly Chord[],
): ReadonlyMap<string, readonly string[]> {
  const byChord = new Map<string, Command[]>();
  for (const command of list) {
    // By its keycaps: a digit written by its physical key and one written by
    // its character are the same press on the layouts chords are shown for.
    for (const keys of new Set(chordOf(command.id).map((c) => chordKeys(c).join('+')))) {
      byChord.set(keys, [...(byChord.get(keys) ?? []), command]);
    }
  }
  const found = new Map<string, string[]>();
  for (const same of byChord.values()) {
    for (const a of same) {
      for (const b of same) {
        if (a === b || !sharePane(a, b)) continue;
        const ids = found.get(a.id) ?? [];
        if (!ids.includes(b.id)) found.set(a.id, [...ids, b.id]);
      }
    }
  }
  return found;
}

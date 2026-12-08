import { chord, type Chord } from '@shared/keyChord';
import { os, type Os } from '@renderer/lib';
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

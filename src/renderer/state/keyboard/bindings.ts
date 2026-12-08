import { chord, type Chord } from '@shared/keyChord';
import { os, type Os } from '@renderer/lib';
import type { KeyOverrides } from '@renderer/state/settings';
import { commands } from './commands';

// Every key press reads every command's chords; a spec is parsed once.
const parsed = new Map<string, Chord>();
const parse = (spec: string): Chord => {
  const known = parsed.get(spec);
  if (known) return known;
  const c = chord(spec);
  parsed.set(spec, c);
  return c;
};

/** A command's chords on `on`: the user's override, else its default there. */
export function chordsOf(id: string, overrides: KeyOverrides, on: Os = os): readonly Chord[] {
  const keys = commands.get(id)?.keys;
  const specs = overrides[id] ?? (on === 'darwin' ? keys?.darwin : keys?.other) ?? [];
  return specs.map(parse);
}

import type { Chord } from './keyChord';

/** A menu item that runs a renderer command; main knows it only by `id`. */
export interface MenuEntry {
  id: string;
  label: string;
  /** The key it shows, and on macOS holds; null: none. */
  chord: Chord | null;
}

/** The command items of the app menu, as the renderer pushes them. */
export interface AppMenuModel {
  file: readonly MenuEntry[];
}

import type { Chord } from './keyChord';

/** A menu item that runs a renderer command; main knows it only by `id`. */
export interface MenuCommand {
  id: string;
  label: string;
  /** The key it shows, and on macOS holds; null: none. */
  chord: Chord | null;
  /** false: greyed, and a click does nothing. */
  enabled: boolean;
}

/** One line of a menu: a command, or a separator between groups. */
export type MenuEntry = MenuCommand | { separator: true };

/** The command items of the app menu, as the renderer pushes them. */
export interface AppMenuModel {
  file: readonly MenuEntry[];
  /** Empty: the menu bar has no Go menu. */
  go: readonly MenuEntry[];
}

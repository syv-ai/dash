import type { AppMenuModel, MenuEntry } from '@shared/appMenu';
import type { Chord } from '@shared/keyChord';
import { bus, ipc, onSelect, type StoreModule } from '@renderer/platform';
import { chordsOf, commands, TAB_CLOSE, type Command } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';

// The menu's own labels: a macOS menu item is in title case.
const FILE: readonly { id: string; label: string }[] = [
  { id: TAB_CLOSE, label: 'Close Tab' },
  { id: 'window.close', label: 'Close Window' },
];

/** The app menu's command items: those registered, each with its first chord now. */
export function menuModel(
  list: readonly Command[],
  chordOf: (id: string) => Chord | null,
): AppMenuModel {
  const registered = new Set(list.map((c) => c.id));
  const file = FILE.filter(({ id }) => registered.has(id)).map(
    ({ id, label }): MenuEntry => ({ id, label, chord: chordOf(id) }),
  );
  return { file };
}

/**
 * Keeps main's menu in step with the registry and the user's keys, and runs
 * the command a menu click names where focus is, as its chord would.
 */
export const menuModule: StoreModule = {
  name: 'menu',
  after: ['keyboard', 'settings', 'shellCommands'],
  init({ add }) {
    let sent = '';
    const push = () => {
      const model = menuModel(commands.all(), (id) => chordsOf(id)[0] ?? null);
      // Every registration at boot asks again; main rebuilds the menu only on a change.
      const json = JSON.stringify(model);
      if (json === sent) return;
      sent = json;
      ipc().setMenu(model);
    };
    push();
    add(commands.subscribe(push));
    add(onSelect(useSettings, (s) => s.keybindings, push));
    add(bus.on('app:runCommand', ({ id }) => void commands.run(id)));
  },
};

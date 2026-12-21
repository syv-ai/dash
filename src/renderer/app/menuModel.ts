import type { AppMenuModel, MenuEntry } from '@shared/appMenu';
import type { Chord } from '@shared/keyChord';
import { bus, ipc, onSelect, type StoreModule } from '@renderer/platform';
import { chordsOf, commands, TAB_CLOSE, type Command } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';

/** A menu's items in groups, each by its command and the menu's own label. */
type Groups = readonly (readonly { id: string; label: string }[])[];

// The menu's own labels: a macOS menu item is in title case, and one that
// asks for more before it acts ends in an ellipsis.
const FILE: Groups = [
  [
    { id: TAB_CLOSE, label: 'Close Tab' },
    { id: 'window.close', label: 'Close Window' },
  ],
  [{ id: 'task.new', label: 'New Task…' }],
];

const GO: Groups = [
  [
    { id: 'pane.goTo', label: 'Go To…' },
    { id: 'pane.terminal', label: 'Terminal' },
    { id: 'pane.next', label: 'Next Pane' },
    { id: 'pane.prev', label: 'Previous Pane' },
    { id: 'pane.left', label: 'Pane to the Left' },
    { id: 'pane.right', label: 'Pane to the Right' },
    { id: 'pane.up', label: 'Pane Above' },
    { id: 'pane.down', label: 'Pane Below' },
  ],
  [
    { id: 'view.files', label: 'Files' },
    { id: 'view.changes', label: 'Changes' },
    { id: 'view.history', label: 'History' },
    { id: 'view.agent', label: 'Agent' },
    { id: 'view.issues', label: 'Issues' },
    { id: 'view.prs', label: 'Pull Requests' },
  ],
  [
    { id: 'task.next', label: 'Next Task' },
    { id: 'task.prev', label: 'Previous Task' },
    { id: 'orchestrator.open', label: 'Orchestrator' },
    { id: 'palette.tasks', label: 'Find Task…' },
    { id: 'palette.files', label: 'Open File…' },
  ],
];

const SEPARATOR: MenuEntry = { separator: true };

/** The registered commands of `groups`, a separator between the groups that have any. */
function entries(
  groups: Groups,
  registered: ReadonlySet<string>,
  chordOf: (id: string) => Chord | null,
): MenuEntry[] {
  return groups
    .map((group) =>
      group
        .filter(({ id }) => registered.has(id))
        .map(({ id, label }): MenuEntry => ({ id, label, chord: chordOf(id) })),
    )
    .filter((group) => group.length > 0)
    .flatMap((group, i) => (i === 0 ? group : [SEPARATOR, ...group]));
}

/** The app menu's command items: those registered, each with its first chord now. */
export function menuModel(
  list: readonly Command[],
  chordOf: (id: string) => Chord | null,
): AppMenuModel {
  const registered = new Set(list.map((c) => c.id));
  return { file: entries(FILE, registered, chordOf), go: entries(GO, registered, chordOf) };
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
      ipc().send('app:setMenu', model);
    };
    push();
    add(commands.subscribe(push));
    add(onSelect(useSettings, (s) => s.keybindings, push));
    add(bus.on('app:runCommand', ({ id }) => void commands.run(id)));
  },
};

import type { AppMenuModel, MenuEntry } from '@shared/appMenu';
import type { Chord } from '@shared/keyChord';
import { bus, ipc, onSelect, type StoreModule } from '@renderer/platform';
import { chordsOf, commands, TAB_CLOSE, type Command } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { sidebarPlaces } from '@renderer/features/inspector';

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

const go = (): Groups => [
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
  sidebarPlaces().map((p) => ({ id: p.command, label: p.label })),
  [
    { id: 'task.next', label: 'Next Task' },
    { id: 'task.prev', label: 'Previous Task' },
    { id: 'orchestrator.open', label: 'Orchestrator' },
    { id: 'palette.tasks', label: 'Find Task…' },
    { id: 'palette.files', label: 'Open File…' },
  ],
];

/** Is `id` a place of the task sidebar's. */
const isPlace = (id: string) => sidebarPlaces().some((p) => p.command === id);

const SEPARATOR: MenuEntry = { separator: true };

/** The registered commands of `groups`, a separator between the groups that have any. */
function entries(
  groups: Groups,
  registered: ReadonlySet<string>,
  chordOf: (id: string) => Chord | null,
  available: (id: string) => boolean,
): MenuEntry[] {
  return groups
    .map((group) =>
      group
        .filter(({ id }) => registered.has(id))
        .map(
          ({ id, label }): MenuEntry => ({ id, label, chord: chordOf(id), enabled: available(id) }),
        ),
    )
    .filter((group) => group.length > 0)
    .flatMap((group, i) => (i === 0 ? group : [SEPARATOR, ...group]));
}

/**
 * Whether the item can be clicked now. A place of the task sidebar's: while the
 * sidebar on screen answers its command, as Go to… greys it. Any other item
 * always can: what it does hangs on where focus is, which the registry reads
 * at the key and tells nobody of, so a state pushed here would go stale.
 */
const canRun = (id: string): boolean => !isPlace(id) || commands.handler(id, null) !== null;

/** The app menu's command items: those registered, each with its first chord now and whether it is `available`. */
export function menuModel(
  list: readonly Command[],
  chordOf: (id: string) => Chord | null,
  available: (id: string) => boolean,
): AppMenuModel {
  const registered = new Set(list.map((c) => c.id));
  return {
    file: entries(FILE, registered, chordOf, available),
    go: entries(go(), registered, chordOf, available),
  };
}

/**
 * Keeps main's menu in step with the registry, the views on screen, the
 * user's keys and what they call the views, and runs the command a menu click names where focus is, as its chord would.
 */
export const menuModule: StoreModule = {
  name: 'menu',
  after: ['keyboard', 'settings', 'shellCommands'],
  init({ add }) {
    let sent = '';
    const push = () => {
      const model = menuModel(commands.all(), (id) => chordsOf(id)[0] ?? null, canRun);
      // Main rebuilds the whole menu on each send, so only a change is sent.
      const json = JSON.stringify(model);
      if (json === sent) return;
      sent = json;
      ipc().send('app:setMenu', model);
    };
    push();
    // One push for all that changes together: a task switch takes the old
    // sidebar's answers away and brings the new one's in the same commit.
    let due = false;
    let stopped = false;
    const pushSoon = () => {
      if (due) return;
      due = true;
      queueMicrotask(() => {
        due = false;
        if (!stopped) push();
      });
    };
    add(() => (stopped = true));
    add(commands.subscribe(pushSoon));
    add(onSelect(useSettings, (s) => s.keybindings, pushSoon));
    add(onSelect(useSettings, (s) => s.contextTab, pushSoon));
    add(bus.on('app:runCommand', ({ id }) => void commands.run(id)));
  },
};

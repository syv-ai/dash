import type { StoreModule } from '@renderer/platform';
import { commands, focus, type Command } from '@renderer/state/keyboard';
import { type PaletteMode, useUi } from '@renderer/state/ui';
import { notesOnScreen } from '@renderer/features/comments';
import { GO_TO_NOTES, goToRows, showGoToNotes, toggleGoTo } from './goToPlaces';

/** Open the box in `mode`, turn an open one to it, or close it when it already shows it. */
function toggle(mode: PaletteMode): void {
  const ui = useUi.getState();
  if (ui.palette === mode) ui.closePalette();
  else ui.openPalette(mode);
}

// Off macOS the Ctrl+Shift chord comes first: a bare Ctrl chord is the
// terminal's, so only that one works from there.
export const paletteCommands: readonly Command[] = [
  {
    id: 'palette.tasks',
    label: 'Find task',
    category: 'Tasks',
    keys: { darwin: ['Meta+k'], other: ['Ctrl+k'] },
    run: () => toggle('tasks'),
  },
  {
    id: 'palette.commands',
    label: 'Run command',
    category: 'Navigation',
    keys: { darwin: ['Meta+Shift+p'], other: ['Ctrl+Shift+p'] },
    run: () => toggle('commands'),
  },
  {
    id: 'palette.files',
    label: 'Open file by name',
    category: 'Navigation',
    keys: { darwin: ['Meta+p'], other: ['Ctrl+Shift+o', 'Ctrl+p'] },
    run: () => toggle('files'),
  },
  {
    id: 'pane.goTo',
    label: 'Go to…',
    category: 'Navigation',
    keys: { darwin: ['Meta+e'], other: ['Ctrl+Shift+e', 'Ctrl+e'] },
    // Nowhere to go (no task on screen): the key stays the focused element's.
    enabled: () => goToRows(focus.pane()?.id ?? null).some((r) => r.available),
    run: toggleGoTo,
  },
  {
    id: GO_TO_NOTES,
    label: 'Go to note…',
    category: 'Notes',
    enabled: () => notesOnScreen.list().length > 0,
    run: showGoToNotes,
  },
];

/** The palette's commands' registration: the box's state is the ui store's. */
export const paletteModule: StoreModule = {
  name: 'palette',
  after: ['keyboard'],
  init({ add }) {
    add(commands.register(paletteCommands));
  },
};

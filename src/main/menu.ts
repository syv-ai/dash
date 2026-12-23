import { Menu, type MenuItemConstructorOptions } from 'electron';
import type { AppMenuModel, MenuEntry } from '@shared/appMenu';
import type { Chord } from '@shared/keyChord';
import { sendTo } from '@main/utils/broadcast';
import { mainWindow } from '@main/utils/appWindow';
import { zoom } from './zoom';
import type { ZoomCommand } from './zoomLevel';

/*
 * The app menu. Its command items are the renderer's (the registry owns their
 * ids, labels and keys): main draws what it is sent and reports a click back
 * as `app:runCommand`. Before the first push, File holds Electron's own Close
 * Window on ⌘⇧W, so ⌘W never closes the window, even while the page loads.
 */

/** What a click on a menu item does. */
interface MenuActions {
  command(id: string): void;
  zoom(command: ZoomCommand): void;
}

// The KeyboardEvent.code of a physical chord, and the named keys whose
// accelerator name differs; a letter or a digit is itself, upper-cased.
const ACCELERATOR_KEYS: Readonly<Record<string, string>> = {
  Backquote: '`',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Slash: '/',
  Period: '.',
  Comma: ',',
  Semicolon: ';',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ' ': 'Space',
  '+': 'Plus',
};

const acceleratorKey = (c: Chord): string => {
  const key = c.physical ? c.key.replace(/^(Key|Digit)(?=.$)/, '') : c.key;
  return ACCELERATOR_KEYS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
};

/** Electron's accelerator for a chord: 'Command+Shift+W', 'Ctrl+PageUp'. */
export function acceleratorOf(c: Chord): string {
  const mods = [c.meta && 'Command', c.ctrl && 'Ctrl', c.alt && 'Alt', c.shift && 'Shift'].filter(
    Boolean,
  );
  return [...mods, acceleratorKey(c)].join('+');
}

function entryItem(
  entry: MenuEntry,
  platform: NodeJS.Platform,
  on: MenuActions,
): MenuItemConstructorOptions {
  if ('separator' in entry) return { type: 'separator' };
  return {
    label: entry.label,
    enabled: entry.enabled,
    ...(entry.chord && { accelerator: acceleratorOf(entry.chord) }),
    // Off macOS the menu only shows the key: held by the menu, a bare Ctrl
    // chord would never reach the terminal, which the renderer's dispatcher
    // decides. On macOS ⌘ never reaches the terminal, and the menu sees a
    // chord only when the page left it alone.
    ...(platform !== 'darwin' && { registerAccelerator: false }),
    click: () => on.command(entry.id),
  };
}

/** The app menu's template for `platform`; `model` null until the renderer's first push. */
export function menuTemplate(
  model: AppMenuModel | null,
  platform: NodeJS.Platform,
  on: MenuActions,
): MenuItemConstructorOptions[] {
  const mac = platform === 'darwin';
  const file: MenuItemConstructorOptions = {
    label: 'File',
    submenu: [
      ...(model
        ? model.file.map((entry) => entryItem(entry, platform, on))
        : [{ role: 'close' as const, accelerator: 'CmdOrCtrl+Shift+W' }]),
      ...(mac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const }]),
    ],
  };
  const view: MenuItemConstructorOptions = {
    label: 'View',
    submenu: [
      { role: 'reload' },
      // No key: ⌘⇧R is a Dash chord.
      {
        label: 'Force Reload',
        click: () => mainWindow()?.webContents.reloadIgnoringCache(),
      },
      // Ctrl+Shift+I is a Dash chord off macOS.
      { role: 'toggleDevTools', accelerator: mac ? 'Alt+Command+I' : 'F12' },
      { type: 'separator' },
      { label: 'Actual Size', accelerator: 'CmdOrCtrl+0', click: () => on.zoom('reset') },
      { label: 'Zoom In', accelerator: 'CmdOrCtrl+Plus', click: () => on.zoom('in') },
      {
        label: 'Zoom In',
        accelerator: 'CmdOrCtrl+=',
        visible: false,
        acceleratorWorksWhenHidden: true,
        click: () => on.zoom('in'),
      },
      { label: 'Zoom Out', accelerator: 'CmdOrCtrl+-', click: () => on.zoom('out') },
      { type: 'separator' },
      { role: 'togglefullscreen' },
    ],
  };
  const go: MenuItemConstructorOptions[] = model?.go.length
    ? [{ label: 'Go', submenu: model.go.map((entry) => entryItem(entry, platform, on)) }]
    : [];
  // Electron's Window menu off macOS holds Close on Ctrl+W, the shell's delete-word.
  const window: MenuItemConstructorOptions = mac
    ? { role: 'windowMenu' }
    : { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }] };
  return [
    ...(mac ? [{ role: 'appMenu' as const }] : []),
    file,
    { role: 'editMenu' },
    view,
    ...go,
    window,
  ];
}

const ACTIONS: MenuActions = {
  command: (id) => {
    const window = mainWindow();
    if (window) sendTo(window, 'app:runCommand', { id });
  },
  zoom,
};

function apply(model: AppMenuModel | null): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate(model, process.platform, ACTIONS)));
}

/** The menu before the renderer pushes its own. */
export function installAppMenu(): void {
  apply(null);
}

/** The menu with the renderer's command items. */
export function setAppMenu(model: AppMenuModel): void {
  // On Windows the window has no menu (window.ts), and setting the app menu
  // would give every window this one.
  if (process.platform === 'win32') return;
  apply(model);
}

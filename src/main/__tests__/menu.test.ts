import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { chord } from '@shared/keyChord';
import type { AppMenuModel } from '@shared/appMenu';
import { acceleratorOf, menuTemplate } from '../menu';

// The template only: nothing here builds a menu.
vi.mock('electron', () => ({ Menu: {}, BrowserWindow: {}, app: {} }));

const PLATFORMS = ['darwin', 'linux', 'win32'] as const;

const modelOn = (platform: NodeJS.Platform): AppMenuModel => {
  const mod = platform === 'darwin' ? 'Meta' : 'Ctrl';
  return {
    file: [
      { id: 'tab.close', label: 'Close Tab', chord: chord(`${mod}+w`), enabled: true },
      { id: 'window.close', label: 'Close Window', chord: chord(`${mod}+Shift+w`), enabled: true },
      { separator: true },
      { id: 'task.new', label: 'New Task…', chord: chord(`${mod}+n`), enabled: true },
    ],
    go: [
      { id: 'view.files', label: 'Files', chord: chord(`${mod}+Shift+e`), enabled: true },
      { separator: true },
      { id: 'palette.files', label: 'Open File…', chord: null, enabled: true },
    ],
  };
};

const actions = () => ({ command: vi.fn(), zoom: vi.fn() });

/** Every item, submenus included. */
function items(template: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] {
  return template.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? items(item.submenu as MenuItemConstructorOptions[]) : []),
  ]);
}
const byLabel = (template: MenuItemConstructorOptions[], label: string) =>
  items(template).find((i) => i.label === label);

describe('acceleratorOf', () => {
  it.each([
    ['Meta+Shift+w', 'Command+Shift+W'],
    ['Ctrl+PageUp', 'Ctrl+PageUp'],
    ['Meta+Alt+code:Backquote', 'Command+Alt+`'],
    ['Ctrl+Shift+code:Digit1', 'Ctrl+Shift+1'],
    ['Meta+Alt+ArrowLeft', 'Command+Alt+Left'],
    ['Alt+F9', 'Alt+F9'],
  ])('%s is %s', (spec, accelerator) => {
    expect(acceleratorOf(chord(spec))).toBe(accelerator);
  });
});

describe.each(PLATFORMS)('menuTemplate on %s', (platform) => {
  const W = platform === 'darwin' ? 'Command+W' : 'Ctrl+W';
  const taken = (template: MenuItemConstructorOptions[]) =>
    items(template).filter((i) => typeof i.accelerator === 'string');

  it.each([
    ['before the first push', null],
    ['with the model', modelOn(platform)],
  ])('%s, only Close Tab holds the close chord, and no item a Dash chord', (_, model) => {
    const all = taken(menuTemplate(model, platform, actions()));
    expect(all.filter((i) => i.accelerator === W).map((i) => i.label)).toEqual(
      model ? ['Close Tab'] : [],
    );
    const keys = all.map((i) => i.accelerator);
    expect(keys).not.toContain('CmdOrCtrl+Shift+R');
    expect(keys).not.toContain('Ctrl+Shift+I');
    const roles = items(menuTemplate(model, platform, actions())).map((i) => i.role);
    expect(roles).not.toContain('fileMenu');
    expect(roles).not.toContain('forceReload');
    expect(roles).toContain('toggleDevTools');
    if (platform !== 'darwin') expect(roles).not.toContain('windowMenu');
  });

  it('before the first push, Close Window is on ⌘⇧W', () => {
    const close = items(menuTemplate(null, platform, actions())).find((i) => i.role === 'close');
    expect(close?.accelerator).toBe('CmdOrCtrl+Shift+W');
  });

  it('a command item holds its key on macOS only', () => {
    const template = menuTemplate(modelOn(platform), platform, actions());
    for (const label of ['Close Tab', 'Close Window', 'New Task…', 'Files'])
      expect(byLabel(template, label)?.registerAccelerator).toBe(
        platform === 'darwin' ? undefined : false,
      );
  });

  it("a click on Close Tab runs the renderer's tab.close", () => {
    const on = actions();
    const item = byLabel(menuTemplate(modelOn(platform), platform, on), 'Close Tab');
    (item?.click as () => void)();
    expect(on.command).toHaveBeenCalledWith('tab.close');
  });

  it('draws Go after View, separators kept, and none with nothing in it', () => {
    const template = menuTemplate(modelOn(platform), platform, actions());
    const labels = template.map((m) => m.label ?? m.role);
    expect(labels.indexOf('Go')).toBe(labels.indexOf('View') + 1);
    const go = template.find((m) => m.label === 'Go')?.submenu as MenuItemConstructorOptions[];
    expect(go.map((i) => i.label ?? i.type)).toEqual(['Files', 'separator', 'Open File…']);
    expect(go[0]?.accelerator).toBe(platform === 'darwin' ? 'Command+Shift+E' : 'Ctrl+Shift+E');
    expect(go[2]?.accelerator).toBeUndefined();
    const empty = menuTemplate({ ...modelOn(platform), go: [] }, platform, actions());
    expect(empty.map((m) => m.label)).not.toContain('Go');
    expect(menuTemplate(null, platform, actions()).map((m) => m.label)).not.toContain('Go');
  });

  it("a click on a Go item runs the renderer's command", () => {
    const on = actions();
    (byLabel(menuTemplate(modelOn(platform), platform, on), 'Files')?.click as () => void)();
    expect(on.command).toHaveBeenCalledWith('view.files');
  });

  it('greys the items the model says are off, their keys as they were', () => {
    const { file, go } = modelOn(platform);
    const off = go.map((e) => ('id' in e && e.id === 'view.files' ? { ...e, enabled: false } : e));
    const template = menuTemplate({ file, go: off }, platform, actions());
    expect(byLabel(template, 'Files')).toMatchObject({
      enabled: false,
      accelerator: platform === 'darwin' ? 'Command+Shift+E' : 'Ctrl+Shift+E',
    });
    for (const label of ['Close Tab', 'New Task…', 'Open File…'])
      expect(byLabel(template, label)?.enabled).toBe(true);
  });

  it('DevTools has its own key', () => {
    const devTools = items(menuTemplate(null, platform, actions())).find(
      (i) => i.role === 'toggleDevTools',
    );
    expect(devTools?.accelerator).toBe(platform === 'darwin' ? 'Alt+Command+I' : 'F12');
  });
});

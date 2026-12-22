import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chord } from '@shared/keyChord';
import type { AppMenuModel, MenuCommand, MenuEntry } from '@shared/appMenu';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { bus, runInit, type Teardown } from '@renderer/platform';
import { chordsOf, commands, paneCommands } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { sidebarCommands } from '@renderer/features/sidebar';
import { inspectorCommands, SIDEBAR_PLACES } from '@renderer/features/inspector';
import { paletteCommands } from '@renderer/features/palette';
import { menuModel, menuModule } from '../menuModel';
import { shellCommandsModule } from '../commands';
import { createLayout } from '../layout/layoutStore';

/*
 * The menu's command items as the registry and the user's keys make them (the
 * chord each shows is the one the dispatcher takes), what is pushed to main,
 * and a menu click run as its command.
 */

let api: ReturnType<typeof makeElectronApiMock> & { 'app:setMenu': ReturnType<typeof vi.fn> };
const teardowns: Teardown[] = [];
beforeEach(() => {
  api = makeElectronApiMock({ 'app:setMenu': vi.fn() }) as typeof api;
  vi.stubGlobal('window', { electronAPI: api });
  // Nothing focused: the command runs where no pane is.
  vi.stubGlobal('document', { activeElement: null });
});
afterEach(() => {
  for (const teardown of teardowns.splice(0).reverse()) teardown();
  useSettings.setState({ keybindings: {} });
  vi.unstubAllGlobals();
});

const model = () => menuModel(commands.all(), (id) => chordsOf(id, 'darwin')[0] ?? null);
const isCommand = (e: MenuEntry): e is MenuCommand => 'id' in e;
const item = (menu: readonly MenuEntry[], id: string) =>
  menu.filter(isCommand).find((e) => e.id === id);
const closeTab = () => item(model().file, 'tab.close');
const pushed = () =>
  api['app:setMenu'].mock.calls.map(([m]) => m.file.map((e: { id: string }) => e.id));
/** A menu's lines: a command by its id, a separator as '-'. */
const lines = (menu: AppMenuModel['go']) => menu.map((e) => (isCommand(e) ? e.id : '-'));

describe('menuModel', () => {
  it('lists only registered commands', () => {
    expect(model()).toEqual({ file: [], go: [] });
    teardowns.push(commands.register(paneCommands));
    expect(lines(model().file)).toEqual(['tab.close']);
  });

  describe('with every command the app registers', () => {
    beforeEach(() => {
      vi.stubGlobal('window', {
        electronAPI: api,
        addEventListener: () => {},
        removeEventListener: () => {},
      });
      teardowns.push(
        commands.register([
          ...paneCommands,
          ...sidebarCommands,
          ...inspectorCommands,
          ...paletteCommands,
        ]),
        runInit(shellCommandsModule(createLayout().actions).init),
      );
    });

    it('File is Close Tab, Close Window, then New Task', () => {
      expect(lines(model().file)).toEqual(['tab.close', 'window.close', '-', 'task.new']);
    });

    it('Go is Go to…, the panes, the views, then the tasks', () => {
      expect(lines(model().go)).toEqual([
        'pane.goTo',
        'pane.terminal',
        'pane.next',
        'pane.prev',
        'pane.left',
        'pane.right',
        'pane.up',
        'pane.down',
        '-',
        'view.overview',
        'view.files',
        'view.changes',
        'view.threads',
        'view.history',
        'view.agent',
        'view.issues',
        'view.prs',
        'view.details',
        '-',
        'task.next',
        'task.prev',
        'orchestrator.open',
        'palette.tasks',
        'palette.files',
      ]);
    });

    it('lists every place of the task sidebar by the name its tab and Go to… give it', () => {
      for (const place of SIDEBAR_PLACES)
        expect(item(model().go, place.command)?.label).toBe(place.label);
    });

    it("each item shows its command's first chord now", () => {
      useSettings.setState({ keybindings: { 'view.files': ['Meta+Alt+e'] } });
      for (const entry of [...model().file, ...model().go].filter(isCommand))
        expect(entry.chord).toEqual(chordsOf(entry.id, 'darwin')[0] ?? null);
      expect(item(model().go, 'view.files')?.chord).toEqual(chord('Meta+Alt+e'));
    });
  });

  it('a rebound Close tab moves its key, an unbound one has none', () => {
    teardowns.push(commands.register(paneCommands));
    expect(closeTab()?.chord).toEqual(chord('Meta+w'));
    useSettings.setState({ keybindings: { 'tab.close': ['Meta+Alt+w'] } });
    expect(closeTab()?.chord).toEqual(chord('Meta+Alt+w'));
    useSettings.setState({ keybindings: { 'tab.close': [] } });
    expect(closeTab()?.chord).toBeNull();
  });
});

describe('menuModule', () => {
  it('pushes the menu at boot and again only when it changes', () => {
    teardowns.push(runInit(menuModule.init));
    expect(pushed()).toEqual([[]]);
    teardowns.push(commands.register(paneCommands));
    teardowns.push(commands.register([{ id: 'x', label: 'x', category: 'Test' }]));
    expect(pushed()).toEqual([[], ['tab.close']]);
    useSettings.setState({ keybindings: { 'tab.close': ['Meta+Alt+w'] } });
    expect(api['app:setMenu']).toHaveBeenCalledTimes(3);
  });

  it('runs the command a menu click names', () => {
    const run = vi.fn();
    teardowns.push(commands.register([{ id: 'window.close', label: 'w', category: 'Test', run }]));
    teardowns.push(runInit(menuModule.init));
    bus.emit('app:runCommand', { id: 'window.close' });
    expect(run).toHaveBeenCalledOnce();
  });
});

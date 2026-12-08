import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chord } from '@shared/keyChord';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { bus, runInit, type Teardown } from '@renderer/platform';
import { chordsOf, commands, paneCommands } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { menuModel, menuModule } from '../menuModel';

/*
 * The menu's command items as the registry and the user's keys make them (the
 * chord each shows is the one the dispatcher takes), what is pushed to main,
 * and a menu click run as its command.
 */

let api: ReturnType<typeof makeElectronApiMock> & { setMenu: ReturnType<typeof vi.fn> };
const teardowns: Teardown[] = [];
beforeEach(() => {
  api = { ...makeElectronApiMock(), setMenu: vi.fn() };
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
const closeTab = () => model().file.find((e) => e.id === 'tab.close');
const pushed = () => api.setMenu.mock.calls.map(([m]) => m.file.map((e: { id: string }) => e.id));

describe('menuModel', () => {
  it('lists only registered commands', () => {
    expect(model().file).toEqual([]);
    teardowns.push(commands.register(paneCommands));
    expect(model().file.map((e) => e.label)).toEqual(['Close Tab']);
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
    expect(api.setMenu).toHaveBeenCalledTimes(3);
  });

  it('runs the command a menu click names', () => {
    const run = vi.fn();
    teardowns.push(commands.register([{ id: 'window.close', label: 'w', category: 'Test', run }]));
    teardowns.push(runInit(menuModule.init));
    bus.emit('app:runCommand', { id: 'window.close' });
    expect(run).toHaveBeenCalledOnce();
  });
});

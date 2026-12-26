import { afterEach, beforeEach, describe, expect, it, vi, onTestFinished } from 'vitest';
import { chord } from '@shared/keyChord';
import type { AppMenuModel, MenuCommand, MenuEntry } from '@shared/appMenu';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { bus, runInit, type Teardown } from '@renderer/platform';
import { chordsOf, commands, paneCommands } from '@renderer/state/keyboard';
import { useSettings } from '@renderer/state/settings';
import { sidebarCommands } from '@renderer/features/sidebar';
import {
  inspectorCommands,
  sidebarPlaces,
  viewHandlers,
  type ViewShell,
} from '@renderer/features/inspector';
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

const model = () =>
  menuModel(
    commands.all(),
    (id) => chordsOf(id, 'darwin')[0] ?? null,
    () => true,
  );
const isCommand = (e: MenuEntry): e is MenuCommand => 'id' in e;
const item = (menu: readonly MenuEntry[], id: string) =>
  menu.filter(isCommand).find((e) => e.id === id);
/** The labels of the items greyed, or those that can be clicked. */
const labelled = (menu: readonly MenuEntry[], enabled: boolean) =>
  menu.filter(isCommand).flatMap((e) => (e.enabled === enabled ? [e.label] : []));
const closeTab = () => item(model().file, 'tab.close');
const pushed = () =>
  api['app:setMenu'].mock.calls.map(([m]) => m.file.map((e: { id: string }) => e.id));
/** Past the menu's push, which waits for what changes together. */
const settled = () => Promise.resolve();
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
      for (const place of sidebarPlaces())
        expect(item(model().go, place.command)?.label).toBe(place.label);
    });

    it("each item shows its command's first chord now", () => {
      useSettings.setState({ keybindings: { 'view.files': ['Meta+Alt+e'] } });
      for (const entry of [...model().file, ...model().go].filter(isCommand))
        expect(entry.chord).toEqual(chordsOf(entry.id, 'darwin')[0] ?? null);
      expect(item(model().go, 'view.files')?.chord).toEqual(chord('Meta+Alt+e'));
    });
  });

  it('an item is enabled as it is available', () => {
    teardowns.push(commands.register(inspectorCommands));
    const { go } = menuModel(
      commands.all(),
      () => null,
      (id) => id !== 'view.prs',
    );
    expect(labelled(go, false)).toEqual(['PRs']);
    expect(labelled(go, true)).toContain('Files');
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
  it('pushes the menu at boot and again only when it changes', async () => {
    teardowns.push(runInit(menuModule.init));
    expect(pushed()).toEqual([[]]);
    teardowns.push(commands.register(paneCommands));
    await settled();
    teardowns.push(commands.register([{ id: 'x', label: 'x', category: 'Test' }]));
    await settled();
    expect(pushed()).toEqual([[], ['tab.close']]);
    useSettings.setState({ keybindings: { 'tab.close': ['Meta+Alt+w'] } });
    await settled();
    expect(api['app:setMenu']).toHaveBeenCalledTimes(3);
  });

  it('pushes nothing once torn down, a change just before it included', async () => {
    const stop = runInit(menuModule.init);
    teardowns.push(commands.register(paneCommands));
    stop();
    await settled();
    expect(pushed()).toEqual([[]]);
  });

  it('runs the command a menu click names', () => {
    const run = vi.fn();
    teardowns.push(commands.register([{ id: 'window.close', label: 'w', category: 'Test', run }]));
    teardowns.push(runInit(menuModule.init));
    bus.emit('app:runCommand', { id: 'window.close' });
    expect(run).toHaveBeenCalledOnce();
  });
});

describe("the Go menu's views", () => {
  const NORMAL = ['files', 'history', 'agent'] as const;
  const REVIEW = ['overview', 'files', 'threads', 'history'] as const;

  beforeEach(() => {
    teardowns.push(commands.register([...paneCommands, ...inspectorCommands]));
    teardowns.push(runInit(menuModule.init));
  });

  /** A task sidebar on screen, offering its views as `RightInspector` does; its teardown takes it off. */
  function sidebar(over: Partial<ViewShell> = {}) {
    const shell: ViewShell = {
      layout: 'narrow',
      tabs: NORMAL,
      view: 'files',
      scope: 'changed',
      select: vi.fn(),
      pickScope: vi.fn(),
      toggleDetails: vi.fn(),
      showNarrow: vi.fn(),
      unfoldList: vi.fn(),
      focusSheet: vi.fn(),
      showNotes: vi.fn(),
      ...over,
    };
    const off = commands.offer(() => viewHandlers(shell));
    teardowns.push(off);
    return { shell, off };
  }
  const go = (): AppMenuModel['go'] => api['app:setMenu'].mock.lastCall?.[0].go;
  const greyed = () => labelled(go(), false);

  it('are all greyed with no task sidebar on screen, the other items not', () => {
    expect(greyed()).toEqual(sidebarPlaces().map((p) => p.label));
    expect(labelled(go(), true)).toContain('Next Pane');
  });

  it('are greyed where the sidebar on screen has no tab for them', async () => {
    sidebar();
    await settled();
    expect(greyed()).toEqual(['Overview', 'Threads', 'Issues', 'PRs']);
  });

  it('follow the sidebar as its tabs change: a PR found, then review mode', async () => {
    const { shell } = sidebar();
    await settled();
    shell.tabs = [...NORMAL, 'prs'];
    commands.reoffered();
    await settled();
    expect(greyed()).toEqual(['Overview', 'Threads', 'Issues']);
    Object.assign(shell, { tabs: REVIEW, scope: null });
    commands.reoffered();
    await settled();
    expect(greyed()).toEqual(['Changes', 'Agent', 'Issues', 'PRs']);
  });

  it('name Agent as Context once the setting is on', async () => {
    onTestFinished(() => {
      useSettings.setState({ contextTab: false });
    });
    const agent = () => go()?.find((e) => 'id' in e && e.id === 'view.agent');
    expect(agent()).toMatchObject({ label: 'Agent' });
    useSettings.getState().setContextTab(true);
    await settled();
    expect(agent()).toMatchObject({ label: 'Context' });
  });

  it('go grey as the sidebar leaves, and a switch between two alike pushes nothing', async () => {
    const { off } = sidebar();
    await settled();
    const sent = api['app:setMenu'].mock.calls.length;
    off();
    const next = sidebar();
    await settled();
    expect(api['app:setMenu']).toHaveBeenCalledTimes(sent);
    next.off();
    await settled();
    expect(greyed()).toEqual(sidebarPlaces().map((p) => p.label));
  });
});

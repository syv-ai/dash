import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit, type Teardown } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { commands, focus, keyboardModule } from '@renderer/state/keyboard';
import { gitCommands, useGit } from '@renderer/features/git';
import { sidebarCommands } from '@renderer/features/sidebar';
import { projectCommands } from '@renderer/features/projects';
import { settingsCommands } from '@renderer/features/settings';
import type { Os } from '@renderer/lib';
import type { Project, Task } from '@shared/types';
import { shellCommandsModule } from '../commands';
import { createLayout } from '../layout/layoutStore';

/*
 * The app's commands, as the person meets them: each run through the
 * registry, the real stores, and the layout's actions spied on. What each
 * does, what Escape closes, the digit jumps, and Ctrl+Tab's walk over the
 * most recent tasks. Who gets a key first is resolve.test.ts's.
 */

const m = vi.hoisted(() => ({
  stageAll: vi.fn(async () => {}),
  unstageAll: vi.fn(async () => {}),
  openNewTask: vi.fn(async () => {}),
  focusActive: vi.fn((_taskId: string, where: 'agent' | 'drawer') => where === 'agent'),
  os: 'darwin' as Os,
}));
vi.mock('@renderer/lib/os', () => ({
  get os() {
    return m.os;
  },
}));
vi.mock('@renderer/platform/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));
vi.mock('@renderer/features/tasks/newTask', () => ({ openNewTask: m.openNewTask }));
vi.mock('@renderer/features/terminal/browser', () => ({
  sessionRegistry: { focusActive: m.focusActive },
}));
vi.mock('@renderer/features/git/actions', async (actual) => ({
  ...(await actual<object>()),
  stageAll: m.stageAll,
  unstageAll: m.unstageAll,
}));

type Listener = (e: unknown) => void;
type Spied =
  | 'toggleSidebar'
  | 'toggleInspector'
  | 'toggleShellDrawer'
  | 'closeEditor'
  | 'editorShown';
let listeners: Map<string, Set<Listener>>;
let stops: Teardown[];
let layout: ReturnType<typeof createLayout>;
let spies: Record<Spied, ReturnType<typeof vi.fn>>;

const fire = (type: string, e: unknown = {}) => {
  for (const l of listeners.get(type) ?? []) l(e);
};
const run = (id: string) => commands.run(id, null);

/** A keydown sent to the window's listeners, from an element (a div by default) outside any pane. */
function press({ tag = 'DIV', ...init }: Partial<KeyboardEvent> & { tag?: string }) {
  const e = {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    key: '',
    code: '',
    repeat: false,
    defaultPrevented: false,
    ...init,
    target: { tagName: tag, closest: () => null },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  };
  fire('keydown', e);
  return e;
}
const ctrlTab = (shiftKey = false) => run(shiftKey ? 'task.switchPrev' : 'task.switchNext');
const releaseCtrl = () => fire('keyup', { key: 'Control' });

const task = (id: string, projectId = 'p1'): Task =>
  ({ id, projectId, name: id, path: `/w/${id}` }) as Task;
const project = (id: string): Project =>
  ({ id, name: id, path: `/${id}`, isGitRepo: true }) as Project;
const active = () => useProjects.getState().activeTaskId;
/** Show `ids` one after another, as picking them in the sidebar does. */
const view = (...ids: string[]) => ids.forEach((id) => useProjects.setState({ activeTaskId: id }));
/** The tasks with a live session: the ones Ctrl+Tab walks. */
const live = (...ids: string[]) =>
  useRuntime.setState({
    taskActivity: Object.fromEntries(ids.map((id) => [id, { state: 'idle' }])) as never,
  });

beforeEach(() => {
  vi.clearAllMocks();
  m.os = 'darwin';
  listeners = new Map();
  vi.stubGlobal('document', { activeElement: null });
  // The focus tracker's frames (a switch settling, the heal after a command): none come here.
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock(),
    addEventListener: (type: string, l: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(l);
    },
    removeEventListener: (type: string, l: Listener) => listeners.get(type)?.delete(l),
  });
  useSettings.setState({ keybindings: {}, rotationExclusions: new Set(), rotationOrder: [] });
  useUi.setState({
    showSettings: false,
    deleteTaskTarget: null,
    deleteProjectTarget: null,
    remoteControlModalPtyId: null,
    showTaskModal: false,
    showAddProjectModal: false,
    taskFinderOpen: false,
  });
  useGit.setState({ showCommitGraph: false });
  useProjects.setState({
    projects: [project('p1'), project('p2')],
    tasksByProject: { p1: [task('a'), task('b'), task('c')], p2: [task('d', 'p2')] },
    activeProjectId: 'p1',
    activeTaskId: 'a',
    isCreatingTask: false,
  });
  live('a', 'b', 'c');
  layout = createLayout();
  const spy = (name: Spied, value?: unknown) =>
    vi.spyOn(layout.actions, name).mockImplementation((() => value) as never);
  spies = {
    toggleSidebar: spy('toggleSidebar'),
    toggleInspector: spy('toggleInspector'),
    toggleShellDrawer: spy('toggleShellDrawer'),
    closeEditor: spy('closeEditor'),
    editorShown: spy('editorShown', false),
  } as never;
  stops = [
    runInit(keyboardModule.init),
    commands.register([
      ...gitCommands,
      ...sidebarCommands,
      ...projectCommands,
      ...settingsCommands,
    ]),
    runInit(shellCommandsModule(layout.actions).init),
  ];
});
afterEach(() => {
  for (const stop of stops.reverse()) stop();
  vi.unstubAllGlobals();
});

describe('commands: what each does', () => {
  const effects: Array<[string, () => void]> = [
    ['app.toggleSidebar', () => expect(spies.toggleSidebar).toHaveBeenCalledOnce()],
    ['task.toggleSidebar', () => expect(spies.toggleInspector).toHaveBeenCalledOnce()],
    ['palette.tasks', () => expect(useUi.getState().taskFinderOpen).toBe(true)],
    ['task.new', () => expect(m.openNewTask).toHaveBeenCalledWith('p1')],
    ['task.next', () => expect(active()).toBe('b')],
    ['task.prev', () => expect(active()).toBe('c')],
    ['git.stageAll', () => expect(m.stageAll).toHaveBeenCalledWith('/w/a')],
    ['git.unstageAll', () => expect(m.unstageAll).toHaveBeenCalledWith('/w/a')],
    ['git.commitGraph', () => expect(useGit.getState().showCommitGraph).toBe(true)],
    ['app.settings', () => expect(useUi.getState().showSettings).toBe(true)],
    ['project.openFolder', () => expect(useUi.getState().showAddProjectModal).toBe(true)],
    ['pane.terminal', () => expect(m.focusActive.mock.calls).toEqual([['a', 'agent']])],
    ['terminal.toggleShell', () => expect(spies.toggleShellDrawer).toHaveBeenCalledOnce()],
  ];

  it.each(effects)('%s does what it says', (id, did) => {
    expect(run(id)).toBe(true);
    did();
  });

  it("pane.terminal focuses the drawer when the agent's pane isn't shown", () => {
    m.focusActive.mockReturnValueOnce(false);
    run('pane.terminal');
    expect(m.focusActive.mock.calls).toEqual([
      ['a', 'agent'],
      ['a', 'drawer'],
    ]);
  });

  it('the stage keys act only in a task whose folder has git', () => {
    useProjects.setState({ projects: [{ ...project('p1'), isGitRepo: false }, project('p2')] });
    expect(run('git.stageAll')).toBe(false);
    expect(run('git.unstageAll')).toBe(false);
    expect(m.stageAll).not.toHaveBeenCalled();
  });

  it('a key runs its command and is taken; an unbound key is left alone', () => {
    const e = press({ metaKey: true, shiftKey: true, key: 'G', code: 'KeyG' });
    expect(useGit.getState().showCommitGraph).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(press({ key: 'q' }).preventDefault).not.toHaveBeenCalled();
  });

  it('a rebinding takes effect on the next key, with no reload', () => {
    useSettings.setState({ keybindings: { 'git.stageAll': ['Meta+y'] } });
    press({ metaKey: true, shiftKey: true, key: 'A', code: 'KeyA' });
    expect(m.stageAll).not.toHaveBeenCalled();
    press({ metaKey: true, key: 'y', code: 'KeyY' });
    expect(m.stageAll).toHaveBeenCalledOnce();
  });

  it('an unbound command does nothing', () => {
    useSettings.setState({ keybindings: { 'git.stageAll': [] } });
    press({ metaKey: true, shiftKey: true, key: 'A', code: 'KeyA' });
    expect(m.stageAll).not.toHaveBeenCalled();
  });
});

describe('commands: Escape closes only the top-most open thing', () => {
  const esc = () => press({ key: 'Escape', code: 'Escape' });
  const ui = () => useUi.getState();
  /** Top-most first: how each opens, and whether it is still open. */
  const layers: Array<[string, () => void, () => boolean]> = [
    [
      'remote control',
      () => useUi.setState({ remoteControlModalPtyId: 'pty' }),
      () => ui().remoteControlModalPtyId !== null,
    ],
    [
      'delete task',
      () => useUi.setState({ deleteTaskTarget: task('a') }),
      () => ui().deleteTaskTarget !== null,
    ],
    [
      'delete project',
      () => useUi.setState({ deleteProjectTarget: project('p1') }),
      () => ui().deleteProjectTarget !== null,
    ],
    [
      'the editor',
      () => spies.editorShown.mockImplementation(() => true),
      () => spies.closeEditor.mock.calls.length === 0,
    ],
    [
      'commit graph',
      () => useGit.setState({ showCommitGraph: true }),
      () => useGit.getState().showCommitGraph,
    ],
    ['settings', () => useUi.setState({ showSettings: true }), () => ui().showSettings],
    ['task modal', () => useUi.setState({ showTaskModal: true }), () => ui().showTaskModal],
    [
      'add project',
      () => useUi.setState({ showAddProjectModal: true }),
      () => ui().showAddProjectModal,
    ],
  ];

  it.each(layers.map(([name], i) => [name, i] as const))(
    '%s, when it is the top one open',
    (_, i) => {
      // Everything from layer i down is open; only layer i closes.
      for (const [, open] of layers.slice(i)) open();
      const e = esc();
      layers.slice(i).forEach(([name, , isOpen], j) => expect(isOpen(), name).toBe(j !== 0));
      expect(e.preventDefault).toHaveBeenCalledOnce();
    },
  );

  it('the editor closes on the active task’s folder', () => {
    spies.editorShown.mockImplementation(() => true);
    esc();
    expect(spies.closeEditor).toHaveBeenCalledWith('/w/a');
  });

  it('a task modal mid-create stays', () => {
    useUi.setState({ showTaskModal: true });
    useProjects.setState({ isCreatingTask: true });
    const e = esc();
    expect(ui().showTaskModal).toBe(true);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('with nothing open Escape is left alone', () => {
    expect(esc().preventDefault).not.toHaveBeenCalled();
  });
});

describe('commands: Escape goes back before it closes', () => {
  const esc = () => press({ key: 'Escape', code: 'Escape' });
  const page = () => document as { activeElement: unknown };
  const panes: Teardown[] = [];
  beforeEach(() => vi.useFakeTimers());
  // Before the timers go real: a pane leaving with focus hands it on, on a timer.
  afterEach(() => {
    for (const drop of panes.splice(0)) drop();
    vi.useRealTimers();
  });

  /** A registered pane on the fake page, with one focusable row: focusing it is a focus event, as on the page. */
  function paneRow(id: string, kind: 'sidebarList' | 'editor') {
    const root = {
      dataset: { pane: id },
      contains: (el: unknown) => el === row || el === root,
      querySelector: () => row,
      setAttribute: () => {},
      removeAttribute: () => {},
    };
    const row = {
      isConnected: true,
      closest: () => root,
      focus() {
        page().activeElement = row;
        focus.note(row as unknown as Element);
      },
    };
    panes.push(focus.register({ id, kind, el: root as unknown as HTMLElement }));
    return row;
  }

  it('Escape with an opener goes back and closes nothing; from there, the next closes the editor', () => {
    spies.editorShown.mockImplementation(() => true);
    const row = paneRow('list', 'sidebarList');
    const editor = paneRow('editor:0', 'editor');
    row.focus();
    focus.enter('editor:0');
    expect(page().activeElement).toBe(editor);

    const back = esc();
    expect(page().activeElement).toBe(row);
    expect(spies.closeEditor).not.toHaveBeenCalled();
    expect(back.preventDefault).toHaveBeenCalledOnce();

    esc();
    expect(spies.closeEditor).toHaveBeenCalledWith('/w/a');
  });

  it('Escape with no opener closes the top-most open thing', () => {
    spies.editorShown.mockImplementation(() => true);
    paneRow('editor:0', 'editor').focus();
    esc();
    expect(spies.closeEditor).toHaveBeenCalledWith('/w/a');
  });

  it('Escape with nothing to go back to or close is not taken', () => {
    paneRow('editor:0', 'editor').focus();
    expect(esc().preventDefault).not.toHaveBeenCalled();
  });
});

describe('commands: digit jumps', () => {
  it('task.jump.N jumps to the active project’s task by index, within range', () => {
    expect(run('task.jump.3')).toBe(true);
    expect(active()).toBe('c');
    expect(run('task.jump.4')).toBe(false);
    expect(active()).toBe('c');
  });

  it('project.jump.N jumps to a project and its first task, within range', () => {
    run('project.jump.2');
    expect(useProjects.getState().activeProjectId).toBe('p2');
    expect(active()).toBe('d');
    expect(run('project.jump.3')).toBe(false);
  });

  it('⌘⇧ and a digit jump by the physical key, whatever Shift makes of it', () => {
    press({ metaKey: true, shiftKey: true, key: '!', code: 'Digit2' });
    expect(useProjects.getState().activeProjectId).toBe('p2');
  });

  it('⌘0 and Ctrl+digit on macOS jump nowhere', () => {
    press({ metaKey: true, key: '0' });
    press({ ctrlKey: true, key: '1' });
    press({ ctrlKey: true, shiftKey: true, key: '!', code: 'Digit2' });
    expect(active()).toBe('a');
    expect(useProjects.getState().activeProjectId).toBe('p1');
  });
});

describe('commands: Ctrl+Tab walks the most recent tasks', () => {
  it('a single tap lands on the last-viewed task, a second tap toggles back', () => {
    view('b', 'c');
    ctrlTab();
    expect(active()).toBe('b');
    releaseCtrl();
    ctrlTab();
    expect(active()).toBe('c');
  });

  it('a held walk goes deeper and wraps, Shift steps back; only the landing task moves to the front', () => {
    view('b', 'c');
    ctrlTab();
    ctrlTab();
    expect(active()).toBe('a');
    ctrlTab();
    expect(active()).toBe('c');
    ctrlTab(true);
    expect(active()).toBe('a');
    releaseCtrl();
    // The order is now a, c, b: a tap goes to c, a held second Tab on to b.
    ctrlTab();
    expect(active()).toBe('c');
    ctrlTab();
    expect(active()).toBe('b');
  });

  it('a blur ends the walk too; another key up does not', () => {
    view('b', 'c');
    ctrlTab();
    fire('keyup', { key: 'Shift' });
    ctrlTab();
    expect(active()).toBe('a');
    fire('blur');
    // a landed and leads now: a tap goes back to c.
    ctrlTab();
    expect(active()).toBe('c');
  });

  it('ignores auto-repeat but still takes the key', () => {
    const e = press({ ctrlKey: true, key: 'Tab', repeat: true });
    expect(active()).toBe('a');
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('works from a text field and even when a component already handled the key', () => {
    press({ ctrlKey: true, key: 'Tab', tag: 'TEXTAREA', defaultPrevented: true });
    expect(active()).toBe('b');
  });

  it('is not a walk with ⌘ or ⌥ held', () => {
    press({ ctrlKey: true, metaKey: true, key: 'Tab' });
    press({ ctrlKey: true, altKey: true, key: 'Tab' });
    expect(active()).toBe('a');
  });

  it('with fewer than two tasks live there is no walk', () => {
    live('a');
    ctrlTab();
    expect(active()).toBe('a');
  });

  it('from a task outside the rotation, the first step lands on the most recent', () => {
    view('b', 'd');
    ctrlTab();
    expect(active()).toBe('b');
  });

  it('tasks never viewed sort after viewed ones, in rotation order', () => {
    view('b');
    live('b', 'c', 'd');
    useSettings.setState({ rotationOrder: ['d', 'c', 'b'] });
    ctrlTab();
    expect(active()).toBe('d');
    ctrlTab();
    expect(active()).toBe('c');
  });
});

describe('commands: the modules', () => {
  it('teardown removes every listener and every command', () => {
    for (const stop of stops.splice(0).reverse()) stop();
    expect([...listeners.values()].reduce((n, set) => n + set.size, 0)).toBe(0);
    expect(commands.all()).toEqual([]);
  });
});

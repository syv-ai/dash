import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit } from '@renderer/platform';
import { DEFAULT_KEYBINDINGS, useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useGit } from '@renderer/features/git';
import type { KeyBinding, Os } from '@renderer/lib';
import type { Project, Task } from '@shared/types';
import { keymapModule } from '../keymap';
import { createLayout } from '../layout/layoutStore';

/*
 * The app's keyboard, as the person meets it: the keymap module's one
 * keydown listener on a stand-in window, the real stores, and the layout's
 * actions spied on. What each key does, who gets a key first, what Escape
 * closes, and Ctrl+Tab's walk over the most recent tasks.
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
vi.mock('@renderer/features/git', async (actual) => ({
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
let stop: (() => void) | undefined;
let layout: ReturnType<typeof createLayout>;
let spies: Record<Spied, ReturnType<typeof vi.fn>>;

const fire = (type: string, e: unknown = {}) => {
  for (const l of listeners.get(type) ?? []) l(e);
};

interface KeyInit extends Partial<
  Pick<
    KeyboardEvent,
    'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key' | 'code' | 'repeat' | 'defaultPrevented'
  >
> {
  tag?: string;
  inXterm?: boolean;
}

/** A keydown on `tag` (a div by default), sent to the window; `closest` finds `.xterm` when asked. */
function press({ tag = 'DIV', inXterm = false, ...init }: KeyInit) {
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
    target: { tagName: tag, closest: (sel: string) => (sel === '.xterm' && inXterm ? {} : null) },
    preventDefault: vi.fn(),
  };
  fire('keydown', e);
  return e;
}

/** A binding pressed on macOS (mod = ⌘). */
const chord = (b: KeyBinding, extra: KeyInit = {}) =>
  press({
    metaKey: b.mod,
    shiftKey: b.shift,
    altKey: b.alt,
    key: b.key,
    code: b.key.length === 1 ? `Key${b.key.toUpperCase()}` : b.key,
    ...extra,
  });
const bound = (id: string) => DEFAULT_KEYBINDINGS[id]!;
const ctrlTab = (extra: KeyInit = {}) => press({ ctrlKey: true, key: 'Tab', ...extra });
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

function boot(os: Os = 'darwin') {
  stop?.();
  m.os = os;
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock(),
    addEventListener: (type: string, l: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(l);
    },
    removeEventListener: (type: string, l: Listener) => listeners.get(type)?.delete(l),
  });
  stop = runInit(keymapModule(layout.actions).init);
}

beforeEach(() => {
  vi.clearAllMocks();
  listeners = new Map();
  useSettings.setState({
    keybindings: { ...DEFAULT_KEYBINDINGS },
    rotationExclusions: new Set(),
    rotationOrder: [],
  });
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
  stop = undefined;
  boot();
});
afterEach(() => {
  stop?.();
  vi.unstubAllGlobals();
});

describe('keymap: the default bindings', () => {
  const effects: Array<[string, () => void]> = [
    ['toggleSidebar', () => expect(spies.toggleSidebar).toHaveBeenCalledOnce()],
    ['toggleInspector', () => expect(spies.toggleInspector).toHaveBeenCalledOnce()],
    ['findTask', () => expect(useUi.getState().taskFinderOpen).toBe(true)],
    ['newTask', () => expect(m.openNewTask).toHaveBeenCalledWith('p1')],
    ['nextTask', () => expect(active()).toBe('b')],
    ['prevTask', () => expect(active()).toBe('c')],
    ['stageAll', () => expect(m.stageAll).toHaveBeenCalledWith('/w/a')],
    ['unstageAll', () => expect(m.unstageAll).toHaveBeenCalledWith('/w/a')],
    ['commitGraph', () => expect(useGit.getState().showCommitGraph).toBe(true)],
    ['openSettings', () => expect(useUi.getState().showSettings).toBe(true)],
    ['openFolder', () => expect(useUi.getState().showAddProjectModal).toBe(true)],
    ['focusTerminal', () => expect(m.focusActive.mock.calls).toEqual([['a', 'agent']])],
    ['toggleShellDrawer', () => expect(spies.toggleShellDrawer).toHaveBeenCalledOnce()],
  ];

  it.each(effects)('%s does what it says, and takes the key', (id, did) => {
    expect(DEFAULT_KEYBINDINGS[id], id).toBeDefined();
    const e = chord(bound(id));
    did();
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it("focusTerminal focuses the drawer when the agent's pane isn't shown", () => {
    m.focusActive.mockReturnValueOnce(false);
    chord(bound('focusTerminal'));
    expect(m.focusActive.mock.calls).toEqual([
      ['a', 'agent'],
      ['a', 'drawer'],
    ]);
  });

  it('an unbound key does nothing and is not taken', () => {
    const e = press({ key: 'q' });
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(active()).toBe('a');
    expect(useUi.getState().showSettings).toBe(false);
  });

  it('a rebinding takes effect on the next key, with no reload', () => {
    useSettings.setState({
      keybindings: {
        ...DEFAULT_KEYBINDINGS,
        stageAll: { ...bound('stageAll'), key: 'y', shift: false, alt: false },
      },
    });
    chord(bound('stageAll'));
    expect(m.stageAll).not.toHaveBeenCalled();
    press({ metaKey: true, key: 'y' });
    expect(m.stageAll).toHaveBeenCalledOnce();
  });

  it('a binding removed from the map does nothing', () => {
    const rest = { ...DEFAULT_KEYBINDINGS };
    delete rest.stageAll;
    useSettings.setState({ keybindings: rest });
    chord(bound('stageAll'));
    expect(m.stageAll).not.toHaveBeenCalled();
  });

  it('Today: two actions bound to one chord past the shell chords both run', () => {
    useSettings.setState({
      keybindings: { ...DEFAULT_KEYBINDINGS, unstageAll: { ...bound('stageAll') } },
    });
    chord(bound('stageAll'));
    expect(m.stageAll).toHaveBeenCalledOnce();
    expect(m.unstageAll).toHaveBeenCalledOnce();
  });

  it('the stage keys act only in a task whose folder has git', () => {
    useProjects.setState({ projects: [{ ...project('p1'), isGitRepo: false }, project('p2')] });
    chord(bound('stageAll'));
    expect(m.stageAll).not.toHaveBeenCalled();
  });
});

describe('keymap: who gets the key first', () => {
  it('a key a component already handled runs no shortcut', () => {
    chord(bound('openSettings'), { defaultPrevented: true });
    expect(useUi.getState().showSettings).toBe(false);
  });

  it('…unless xterm handled it: the terminal keeps the ⌘ chords', () => {
    chord(bound('openSettings'), { defaultPrevented: true, inXterm: true });
    expect(useUi.getState().showSettings).toBe(true);
  });

  it('typing in an input or textarea runs no app binding', () => {
    useUi.setState({ showAddProjectModal: true });
    for (const tag of ['INPUT', 'TEXTAREA']) {
      chord(bound('openSettings'), { tag });
      chord(bound('newTask'), { tag });
      press({ key: 'Escape', code: 'Escape', tag });
    }
    expect(useUi.getState().showSettings).toBe(false);
    expect(useUi.getState().showAddProjectModal).toBe(true);
    expect(m.openNewTask).not.toHaveBeenCalled();
  });

  it('on macOS the shell chords (sidebar, inspector, find task) work from a text field with ⌘', () => {
    chord(bound('toggleSidebar'), { tag: 'TEXTAREA' });
    chord(bound('toggleInspector'), { tag: 'INPUT' });
    chord(bound('findTask'), { tag: 'INPUT' });
    expect(spies.toggleSidebar).toHaveBeenCalledOnce();
    expect(spies.toggleInspector).toHaveBeenCalledOnce();
    expect(useUi.getState().taskFinderOpen).toBe(true);
  });

  it('off macOS they do not (Ctrl in a field is text editing)', () => {
    boot('linux');
    const b = bound('toggleSidebar');
    press({ ctrlKey: b.mod, shiftKey: b.shift, altKey: b.alt, key: b.key, tag: 'INPUT' });
    expect(spies.toggleSidebar).not.toHaveBeenCalled();
  });

  it('a shell chord stops there: nothing after it runs', () => {
    useSettings.setState({
      keybindings: { ...DEFAULT_KEYBINDINGS, openSettings: { ...bound('toggleSidebar') } },
    });
    chord(bound('toggleSidebar'));
    expect(spies.toggleSidebar).toHaveBeenCalledOnce();
    expect(useUi.getState().showSettings).toBe(false);
  });
});

describe('keymap: Escape closes only the top-most open thing', () => {
  const esc = () => chord(bound('closeDiff'));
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

describe('keymap: ⌘digit jumps', () => {
  it('⌘1…9 jumps to the active project’s task by index, within range', () => {
    press({ metaKey: true, key: '3' });
    expect(active()).toBe('c');
    press({ metaKey: true, key: '4' });
    expect(active()).toBe('c');
  });

  it('⌘⇧1…9 jumps to a project by its physical digit and its first task, within range', () => {
    press({ metaKey: true, shiftKey: true, key: '!', code: 'Digit2' });
    expect(useProjects.getState().activeProjectId).toBe('p2');
    expect(active()).toBe('d');
    press({ metaKey: true, shiftKey: true, key: '#', code: 'Digit3' });
    expect(useProjects.getState().activeProjectId).toBe('p2');
  });

  it('⌘0 and Ctrl+digit jump nowhere', () => {
    press({ metaKey: true, key: '0' });
    press({ ctrlKey: true, key: '1' });
    press({ ctrlKey: true, shiftKey: true, key: '!', code: 'Digit2' });
    expect(active()).toBe('a');
    expect(useProjects.getState().activeProjectId).toBe('p1');
  });
});

describe('keymap: Ctrl+Tab walks the most recent tasks', () => {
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
    ctrlTab({ shiftKey: true });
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
    const e = ctrlTab({ repeat: true });
    expect(active()).toBe('a');
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('works from a text field and even when a component already handled the key', () => {
    ctrlTab({ tag: 'TEXTAREA', defaultPrevented: true });
    expect(active()).toBe('b');
  });

  it('is not a walk with ⌘ or ⌥ held', () => {
    ctrlTab({ metaKey: true });
    ctrlTab({ altKey: true });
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

describe('keymap: the module', () => {
  it('teardown removes every listener', () => {
    stop?.();
    stop = undefined;
    expect([...listeners.values()].reduce((n, set) => n + set.size, 0)).toBe(0);
  });
});

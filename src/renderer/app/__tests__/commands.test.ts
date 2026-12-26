import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { runInit, type Teardown } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { useProjects } from '@renderer/state/projects';
import { commands, focus, keyboardModule } from '@renderer/state/keyboard';
import { gitCommands, useGit } from '@renderer/features/git';
import { sidebarCommands } from '@renderer/features/sidebar';
import { projectCommands } from '@renderer/features/projects';
import { settingsCommands } from '@renderer/features/settings';
import { paletteCommands } from '@renderer/features/palette';
import type { Os } from '@renderer/lib';
import type { Project, Task } from '@shared/types';
import { ORCHESTRATOR_PROJECT_ID, ORCHESTRATOR_TASK_ID } from '@shared/orchestrator';
import { shellCommandsModule } from '../commands';
import { createLayout } from '../layout/layoutStore';

/*
 * The app's commands, as the person meets them: each run through the
 * registry, the real stores, and the layout's actions spied on. What each
 * does, what Escape closes and the digit jumps. Who gets a key first is resolve.test.ts's.
 */

const m = vi.hoisted(() => ({
  stageAll: vi.fn(async () => {}),
  unstageAll: vi.fn(async () => {}),
  openNewTask: vi.fn(async () => {}),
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

const task = (id: string, projectId = 'p1'): Task =>
  ({ id, projectId, name: id, path: `/w/${id}` }) as Task;
const project = (id: string): Project =>
  ({ id, name: id, path: `/${id}`, isGitRepo: true }) as Project;
const active = () => useProjects.getState().activeTaskId;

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
    palette: null,
  });
  useGit.setState({ shownCommitGraph: null });
  useProjects.setState({
    projects: [project('p1'), project('p2')],
    tasksByProject: { p1: [task('a'), task('b'), task('c')], p2: [task('d', 'p2')] },
    activeProjectId: 'p1',
    activeTaskId: 'a',
    orchestrator: null,
    isCreatingTask: false,
  });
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
  vi.spyOn(focus, 'toggleTerminal').mockImplementation(() => {});
  stops = [
    runInit(keyboardModule.init),
    commands.register([
      ...gitCommands,
      ...sidebarCommands,
      ...projectCommands,
      ...settingsCommands,
      ...paletteCommands,
    ]),
    runInit(shellCommandsModule(layout.actions).init),
  ];
});
afterEach(() => {
  for (const stop of stops.reverse()) stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('commands: what each does', () => {
  const effects: Array<[string, () => void]> = [
    ['app.toggleSidebar', () => expect(spies.toggleSidebar).toHaveBeenCalledOnce()],
    ['task.toggleSidebar', () => expect(spies.toggleInspector).toHaveBeenCalledOnce()],
    ['palette.tasks', () => expect(useUi.getState().palette).toBe('tasks')],
    ['task.new', () => expect(m.openNewTask).toHaveBeenCalledWith('p1')],
    ['task.next', () => expect(active()).toBe('b')],
    ['task.prev', () => expect(active()).toBe('c')],
    ['git.stageAll', () => expect(m.stageAll).toHaveBeenCalledWith('/w/a')],
    ['git.unstageAll', () => expect(m.unstageAll).toHaveBeenCalledWith('/w/a')],
    ['git.commitGraph', () => expect(useGit.getState().shownCommitGraph?.projectId).toBe('p1')],
    ['app.settings', () => expect(useUi.getState().showSettings).toBe(true)],
    ['project.openFolder', () => expect(useUi.getState().showAddProjectModal).toBe(true)],
    ['pane.terminal', () => expect(focus.toggleTerminal).toHaveBeenCalledOnce()],
    ['terminal.toggleShell', () => expect(spies.toggleShellDrawer).toHaveBeenCalledOnce()],
  ];

  it.each(effects)('%s does what it says', (id, did) => {
    expect(run(id)).toBe(true);
    did();
  });

  it('the stage keys act only in a task whose folder has git', () => {
    useProjects.setState({ projects: [{ ...project('p1'), isGitRepo: false }, project('p2')] });
    expect(run('git.stageAll')).toBe(false);
    expect(run('git.unstageAll')).toBe(false);
    expect(m.stageAll).not.toHaveBeenCalled();
  });

  it('the commit graph key opens nothing in a plain folder, and still puts away one that is open', () => {
    useProjects.setState({ projects: [{ ...project('p1'), isGitRepo: false }, project('p2')] });
    expect(run('git.commitGraph')).toBe(false);
    expect(useGit.getState().shownCommitGraph).toBeNull();
    useGit.getState().openCommitGraph('p2');
    expect(run('git.commitGraph')).toBe(true);
    expect(useGit.getState().shownCommitGraph).toBeNull();
  });

  it('a key runs its command and is taken; an unbound key is left alone', () => {
    const e = press({ metaKey: true, shiftKey: true, key: 'G', code: 'KeyG' });
    expect(useGit.getState().shownCommitGraph?.projectId).toBe('p1');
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

  it('Open orchestrator has no chord until the person binds one in Settings', () => {
    const builtIn = project(ORCHESTRATOR_PROJECT_ID);
    useProjects.setState({
      orchestrator: { project: builtIn, task: task(ORCHESTRATOR_TASK_ID, builtIn.id) },
    });
    const chord = { metaKey: true, altKey: true, key: 'o', code: 'KeyO' };
    press(chord);
    expect(active()).toBe('a');
    useSettings.setState({ keybindings: { 'orchestrator.open': ['Meta+Alt+o'] } });
    press(chord);
    expect(active()).toBe(ORCHESTRATOR_TASK_ID);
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
      () => useGit.getState().openCommitGraph('p1'),
      () => useGit.getState().shownCommitGraph !== null,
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
      // In its pane, and in no dialog or roving list.
      closest: (selector: string) => (selector === '[data-pane]' ? root : null),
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

  it("task.jump.N counts in the sidebar's order: a main task, then the tasks under it", () => {
    const { tasksByProject } = useProjects.getState();
    const [a, b, c] = tasksByProject.p1!;
    useProjects.setState({
      tasksByProject: { ...tasksByProject, p1: [{ ...a!, parentTaskId: c!.id }, b!, c!] },
    });
    const order = ['b', 'c', 'a'];
    for (const [i, id] of order.entries()) {
      run(`task.jump.${i + 1}`);
      expect(active()).toBe(id);
    }
  });

  it('project.jump.N jumps to a project and its first task, within range', () => {
    run('project.jump.2');
    expect(useProjects.getState().activeProjectId).toBe('p2');
    expect(active()).toBe('d');
    expect(run('project.jump.3')).toBe(false);
  });

  it('project.jump.N goes from one task to the other in one write', () => {
    const selections: string[] = [];
    const off = useProjects.subscribe((s) =>
      selections.push(`${s.activeProjectId}/${s.activeTaskId}`),
    );
    run('project.jump.2');
    off();
    expect(selections).toEqual(['p2/d']);
  });

  it("project.jump.N to a project with no live task leaves an ordinary task's project for its overview", () => {
    useProjects.setState({ projects: [project('p1'), project('p2'), project('p3')] });
    run('project.jump.3');
    expect(useProjects.getState().activeProjectId).toBe('p3');
    expect(active()).toBeNull();
  });

  it('project.jump.N to a project with no live task leaves the orchestrator for its overview', () => {
    const builtIn = project(ORCHESTRATOR_PROJECT_ID);
    useProjects.setState({
      projects: [project('p1'), project('p2'), project('p3')],
      orchestrator: { project: builtIn, task: task(ORCHESTRATOR_TASK_ID, builtIn.id) },
      activeProjectId: builtIn.id,
      activeTaskId: ORCHESTRATOR_TASK_ID,
    });
    run('project.jump.3');
    expect(useProjects.getState().activeProjectId).toBe('p3');
    expect(active()).toBeNull();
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

describe('commands: the modules', () => {
  it('teardown removes every listener and every command', () => {
    for (const stop of stops.splice(0).reverse()) stop();
    expect([...listeners.values()].reduce((n, set) => n + set.size, 0)).toBe(0);
    expect(commands.all()).toEqual([]);
  });
});

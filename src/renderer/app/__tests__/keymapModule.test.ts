import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { registerCommand, runInit } from '@renderer/platform';
import { DEFAULT_KEYBINDINGS, useSettings } from '@renderer/state/settings';
import { useUi } from '@renderer/state/ui';
import { useProjects } from '@renderer/state/projects';
import type { Project, Task } from '@shared/types';
import { keyContext, keymapModule, TaskCycle, VIEW_COMMANDS } from '../keymap';

/*
 * The keymap module: the one keydown listener, reading the stores and the
 * registered view commands at the key.
 */

vi.mock('@renderer/platform/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('@renderer/platform/sounds', () => ({ playPeonSound: vi.fn() }));

let listeners: Map<string, Set<(e: unknown) => void>>;
let stop: () => void;

function press(init: Partial<KeyboardEvent>) {
  const e = {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    key: '',
    code: '',
    repeat: false,
    defaultPrevented: false,
    target: { tagName: 'DIV', closest: () => null },
    preventDefault: vi.fn(),
    ...init,
  };
  for (const l of listeners.get('keydown') ?? []) l(e);
  return e;
}

const task = (id: string): Task => ({ id, projectId: 'p1', name: id, path: `/w/${id}` }) as Task;

beforeEach(() => {
  listeners = new Map();
  vi.stubGlobal('window', {
    electronAPI: makeElectronApiMock({ getPlatform: () => 'darwin' }),
    addEventListener: (type: string, l: (e: unknown) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(l);
    },
    removeEventListener: (type: string, l: (e: unknown) => void) => listeners.get(type)?.delete(l),
  });
  useSettings.setState({ keybindings: { ...DEFAULT_KEYBINDINGS } });
  useUi.setState({ showSettings: false, deleteTaskTarget: null, showTaskModal: false });
  useProjects.setState({
    projects: [{ id: 'p1', name: 'p1', path: '/p1' } as Project],
    tasksByProject: { p1: [task('a'), task('b'), task('c')] },
    activeProjectId: 'p1',
    activeTaskId: 'a',
  });
  stop = runInit(keymapModule.init);
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

describe('keymapModule', () => {
  it('a binding runs the command a view registered for it', () => {
    const run = vi.fn();
    const off = registerCommand(VIEW_COMMANDS.toggleSidebar, { run });
    const e = press({ metaKey: true, key: 'b', code: 'KeyB' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(e.preventDefault).toHaveBeenCalled();
    off();
    press({ metaKey: true, key: 'b', code: 'KeyB' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('a store binding acts on the store: ⌘, opens settings, ⌘2 picks the second task', () => {
    press({ metaKey: true, key: ',', code: 'Comma' });
    expect(useUi.getState().showSettings).toBe(true);
    press({ metaKey: true, key: '2', code: 'Digit2' });
    expect(useProjects.getState().activeTaskId).toBe('b');
  });

  it('a rebinding takes effect without a reload', () => {
    useSettings.setState({
      keybindings: {
        ...DEFAULT_KEYBINDINGS,
        openSettings: { ...DEFAULT_KEYBINDINGS.openSettings!, key: 'j' },
      },
    });
    press({ metaKey: true, key: ',', code: 'Comma' });
    expect(useUi.getState().showSettings).toBe(false);
    press({ metaKey: true, key: 'j', code: 'KeyJ' });
    expect(useUi.getState().showSettings).toBe(true);
  });

  it('Escape closes only the top modal', () => {
    useUi.setState({ showSettings: true, deleteTaskTarget: task('a') });
    press({ key: 'Escape', code: 'Escape' });
    expect(useUi.getState().deleteTaskTarget).toBeNull();
    expect(useUi.getState().showSettings).toBe(true);
  });

  it('Escape asks the editor command whether it shows', () => {
    const run = vi.fn();
    let shown = false;
    const off = registerCommand(VIEW_COMMANDS.closeEditor, { run, enabled: () => shown });
    useUi.setState({ showSettings: true });
    press({ key: 'Escape', code: 'Escape' });
    expect(run).not.toHaveBeenCalled();
    expect(useUi.getState().showSettings).toBe(false);
    shown = true;
    useUi.setState({ showSettings: true });
    press({ key: 'Escape', code: 'Escape' });
    expect(run).toHaveBeenCalledTimes(1);
    expect(useUi.getState().showSettings).toBe(true);
    off();
  });

  it('the key context reads the stores when asked, not when it is built', () => {
    const ctx = keyContext(true, new TaskCycle());
    useUi.setState({ showSettings: true });
    useProjects.setState({ activeTaskId: 'b' });
    expect(ctx.settingsOpen).toBe(true);
    expect(ctx.taskCount).toBe(3);
    ctx.cycleTask(1);
    expect(useProjects.getState().activeTaskId).toBe('c');
  });

  it('typing in an input does not trigger unmodified bindings', () => {
    useUi.setState({ showSettings: true });
    press({
      key: 'Escape',
      code: 'Escape',
      target: { tagName: 'INPUT', closest: () => null } as never,
    });
    expect(useUi.getState().showSettings).toBe(true);
  });

  it('teardown removes every listener', () => {
    stop();
    expect([...listeners.values()].reduce((n, set) => n + set.size, 0)).toBe(0);
    stop = () => {};
  });
});

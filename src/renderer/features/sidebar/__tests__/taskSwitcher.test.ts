import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '@shared/types';
import { MOTION_MS } from '@renderer/lib';
import { runInit, type Teardown } from '@renderer/platform';
import { commands, keyboardModule } from '@renderer/state/keyboard';
import { useProjects } from '@renderer/state/projects';
import { useRuntime } from '@renderer/state/runtime';
import { useSettings } from '@renderer/state/settings';
import { sidebarCommands } from '../commands';
import { taskSwitcherModule, useTaskSwitcher } from '../taskSwitcher';

/*
 * Ctrl+Tab as the person presses it: keys through the window's listeners
 * (the dispatcher's and the switcher's), the real stores. A step only moves
 * the highlight; Ctrl's release switches.
 */

vi.mock('@renderer/platform/toast', () => ({ toast: { error: vi.fn() } }));

type Listener = (e: unknown) => void;
let listeners: Map<string, Set<Listener>>;
let stops: Teardown[];

const fire = (type: string, e: unknown = {}) => {
  for (const l of listeners.get(type) ?? []) l(e);
};

/** A Tab keydown with Ctrl held, from a div outside any pane. */
function tab({
  shift = false,
  tag = 'DIV',
  ...init
}: Partial<KeyboardEvent> & { shift?: boolean; tag?: string } = {}) {
  const e = {
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: shift,
    key: 'Tab',
    code: 'Tab',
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
const release = () => fire('keyup', { key: 'Control' });

const task = (id: string, projectId = 'p1'): Task =>
  ({ id, projectId, name: id, path: `/w/${id}` }) as Task;
const active = () => useProjects.getState().activeTaskId;
const highlighted = () => {
  const { ids, index } = useTaskSwitcher.getState();
  return ids[index];
};
/** Show `ids` one after another, as picking them in the sidebar does. */
const view = (...ids: string[]) => ids.forEach((id) => useProjects.setState({ activeTaskId: id }));
/** The tasks with a live session: the ones Ctrl+Tab walks. */
const live = (...ids: string[]) =>
  useRuntime.setState({
    taskActivity: Object.fromEntries(ids.map((id) => [id, { state: 'idle' }])) as never,
  });

beforeEach(() => {
  vi.useFakeTimers();
  listeners = new Map();
  vi.stubGlobal('document', { activeElement: null });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('window', {
    addEventListener: (type: string, l: Listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(l);
    },
    removeEventListener: (type: string, l: Listener) => listeners.get(type)?.delete(l),
  });
  useSettings.setState({ keybindings: {}, rotationExclusions: new Set(), rotationOrder: [] });
  useProjects.setState({
    tasksByProject: { p1: [task('a'), task('b'), task('c')], p2: [task('d', 'p2')] },
    activeProjectId: 'p1',
    activeTaskId: 'a',
  });
  live('a', 'b', 'c');
  stops = [
    runInit(keyboardModule.init),
    commands.register(sidebarCommands),
    runInit(taskSwitcherModule.init),
  ];
});
afterEach(() => {
  for (const stop of stops.reverse()) stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('taskSwitcher: the walk', () => {
  it('a tap lands on the last-viewed task on release, and a second tap toggles back', () => {
    view('b', 'c');
    tab();
    release();
    expect(active()).toBe('b');
    tab();
    release();
    expect(active()).toBe('c');
  });

  it("lists tasks never viewed in the sidebar's order: a main task, then the tasks under it", () => {
    useProjects.setState({
      tasksByProject: { p1: [{ ...task('c'), parentTaskId: 'b' }, task('a'), task('b')] },
    });
    tab();
    expect(useTaskSwitcher.getState().ids).toEqual(['a', 'b', 'c']);
  });

  it('no task switches while Ctrl is held', () => {
    view('b', 'c');
    tab();
    tab();
    expect(highlighted()).toBe('a');
    expect(active()).toBe('c');
  });

  it('two steps then release lands on the third most recent, which moves to the front', () => {
    view('b', 'c');
    tab();
    tab();
    release();
    expect(active()).toBe('a');
    // The order is now a, c, b: a tap goes to c.
    tab();
    release();
    expect(active()).toBe('c');
  });

  it('Shift steps back and wraps', () => {
    view('b', 'c');
    tab({ shift: true });
    expect(highlighted()).toBe('a');
    tab({ shift: true });
    expect(highlighted()).toBe('b');
    tab();
    expect(highlighted()).toBe('a');
    release();
    expect(active()).toBe('a');
  });

  it('a blur cancels: the active task is unchanged and the MRU order too', () => {
    view('b', 'c');
    tab();
    tab();
    fire('blur');
    expect(active()).toBe('c');
    expect(useTaskSwitcher.getState().walking).toBe(false);
    release();
    expect(active()).toBe('c');
    // Still c, b, a: a tap goes to b.
    tab();
    release();
    expect(active()).toBe('b');
  });

  it('another key up does not end the walk', () => {
    view('b', 'c');
    tab();
    fire('keyup', { key: 'Shift' });
    tab();
    release();
    expect(active()).toBe('a');
  });

  it('auto-repeat does not step, but the key is still taken', () => {
    view('b', 'c');
    tab();
    const e = tab({ repeat: true });
    expect(e.preventDefault).toHaveBeenCalled();
    release();
    expect(active()).toBe('b');
  });

  it('fewer than two tasks: no walk', () => {
    live('a');
    tab();
    expect(useTaskSwitcher.getState().walking).toBe(false);
    release();
    expect(active()).toBe('a');
  });

  it('works from a text field and when a component already handled the key; not with ⌘ or ⌥', () => {
    view('b', 'c');
    tab({ metaKey: true });
    tab({ altKey: true });
    expect(useTaskSwitcher.getState().walking).toBe(false);
    tab({ tag: 'TEXTAREA', defaultPrevented: true });
    release();
    expect(active()).toBe('b');
  });

  it('from a task outside the rotation, the first step lands on the most recent', () => {
    view('b', 'd');
    tab();
    release();
    expect(active()).toBe('b');
    expect(useProjects.getState().activeProjectId).toBe('p1');
  });

  it('tasks never viewed sort after viewed ones, in rotation order', () => {
    view('b');
    live('b', 'c', 'd');
    useSettings.setState({ rotationOrder: ['d', 'c', 'b'] });
    tab();
    expect(highlighted()).toBe('d');
    tab();
    expect(highlighted()).toBe('c');
    release();
    expect(active()).toBe('c');
  });
});

describe('taskSwitcher: the overlay', () => {
  it('shows only once Ctrl has been held past a tap, and closes on release', () => {
    tab();
    expect(useTaskSwitcher.getState().open).toBe(false);
    vi.advanceTimersByTime(MOTION_MS.quick);
    expect(useTaskSwitcher.getState().open).toBe(true);
    release();
    expect(useTaskSwitcher.getState().open).toBe(false);
  });

  it('a tap never shows it', () => {
    tab();
    release();
    vi.advanceTimersByTime(MOTION_MS.calm);
    expect(useTaskSwitcher.getState().open).toBe(false);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_KEYBINDINGS, type KeyBinding } from '../keybindings';
import {
  bindCycleCommit,
  handleGlobalKey,
  TaskCycle,
  type GlobalKeyContext,
  type GlobalKeyEvent,
} from '../keymap';

type Actions = {
  [K in keyof GlobalKeyContext as GlobalKeyContext[K] extends (...a: never[]) => unknown
    ? K
    : never]: ReturnType<typeof vi.fn>;
};

function makeCtx(over: Partial<GlobalKeyContext> = {}): GlobalKeyContext & Actions {
  const fns = {
    cycleRotation: vi.fn(),
    toggleSidebar: vi.fn(),
    toggleInspector: vi.fn(),
    toggleTaskFinder: vi.fn(),
    newTask: vi.fn(),
    cycleTask: vi.fn(),
    stageAll: vi.fn(),
    unstageAll: vi.fn(),
    toggleCommitGraph: vi.fn(),
    toggleSettings: vi.fn(),
    openFolder: vi.fn(),
    closeRemoteControl: vi.fn(),
    closeDeleteTask: vi.fn(),
    closeDeleteProject: vi.fn(),
    editorShown: vi.fn(() => false),
    closeEditor: vi.fn(),
    closeCommitGraph: vi.fn(),
    closeSettings: vi.fn(),
    closeTaskModal: vi.fn(),
    closeAddProject: vi.fn(),
    jumpToProject: vi.fn(),
    jumpToTask: vi.fn(),
    focusTerminal: vi.fn(),
    toggleShellDrawer: vi.fn(),
  };
  return {
    isMac: true,
    keybindings: { ...DEFAULT_KEYBINDINGS },
    remoteControlOpen: false,
    deleteTaskOpen: false,
    deleteProjectOpen: false,
    commitGraphOpen: false,
    settingsOpen: false,
    taskModalClosable: false,
    addProjectOpen: false,
    projectCount: 0,
    taskCount: 0,
    ...fns,
    ...over,
  } as GlobalKeyContext & Actions;
}

/** A keydown on `tag` (a div by default); `closest` finds `.xterm` when asked. */
function key(
  init: Partial<Omit<GlobalKeyEvent, 'target' | 'preventDefault'>> & {
    tag?: string;
    inXterm?: boolean;
  },
): GlobalKeyEvent & { preventDefault: ReturnType<typeof vi.fn<() => void>> } {
  const { tag = 'DIV', inXterm = false, ...rest } = init;
  return {
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    key: '',
    code: '',
    repeat: false,
    defaultPrevented: false,
    ...rest,
    target: {
      tagName: tag,
      closest: (sel: string) => (sel === '.xterm' && inXterm ? {} : null),
    } as unknown as EventTarget,
    preventDefault: vi.fn<() => void>(),
  };
}

/** The event a binding fires on macOS (mod = ⌘). */
function chord(b: KeyBinding, extra: Parameters<typeof key>[0] = {}) {
  return key({
    metaKey: b.mod,
    shiftKey: b.shift,
    altKey: b.alt,
    key: b.key,
    code: b.key.length === 1 ? `Key${b.key.toUpperCase()}` : b.key,
    ...extra,
  });
}

/** Each simple binding and the action it runs. */
const SIMPLE: Array<[string, keyof Actions, unknown[]]> = [
  ['toggleSidebar', 'toggleSidebar', []],
  ['toggleInspector', 'toggleInspector', []],
  ['findTask', 'toggleTaskFinder', []],
  ['newTask', 'newTask', []],
  ['nextTask', 'cycleTask', [1]],
  ['prevTask', 'cycleTask', [-1]],
  ['stageAll', 'stageAll', []],
  ['unstageAll', 'unstageAll', []],
  ['commitGraph', 'toggleCommitGraph', []],
  ['openSettings', 'toggleSettings', []],
  ['openFolder', 'openFolder', []],
  ['focusTerminal', 'focusTerminal', []],
  ['toggleShellDrawer', 'toggleShellDrawer', []],
];

describe('handleGlobalKey: default bindings', () => {
  it.each(SIMPLE.filter(([id]) => DEFAULT_KEYBINDINGS[id]))('%s runs %s', (id, action, args) => {
    const ctx = makeCtx();
    const e = chord(DEFAULT_KEYBINDINGS[id]!);
    handleGlobalKey(e, ctx);
    expect(ctx[action]).toHaveBeenCalledWith(...args);
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('every binding the handler names exists in the defaults', () => {
    for (const [id] of SIMPLE) expect(DEFAULT_KEYBINDINGS[id], id).toBeDefined();
    expect(DEFAULT_KEYBINDINGS.closeDiff).toBeDefined();
  });

  it('an unbound key runs nothing and is not prevented', () => {
    const ctx = makeCtx();
    const e = key({ key: 'q' });
    handleGlobalKey(e, ctx);
    for (const [, action] of SIMPLE) expect(ctx[action]).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('a rebinding takes effect on the next key', () => {
    const ctx = makeCtx({
      keybindings: {
        ...DEFAULT_KEYBINDINGS,
        stageAll: { ...DEFAULT_KEYBINDINGS.stageAll!, key: 'y', shift: false, alt: false },
      },
    });
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.stageAll!), ctx);
    expect(ctx.stageAll).not.toHaveBeenCalled();
    handleGlobalKey(key({ metaKey: true, key: 'y' }), ctx);
    expect(ctx.stageAll).toHaveBeenCalledTimes(1);
  });

  it('a binding removed from the map does nothing', () => {
    const { stageAll: _, ...rest } = DEFAULT_KEYBINDINGS;
    const ctx = makeCtx({ keybindings: rest });
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.stageAll!), ctx);
    expect(ctx.stageAll).not.toHaveBeenCalled();
  });

  it('Today: two actions bound to one chord past the shell chords both run', () => {
    const ctx = makeCtx({
      keybindings: {
        ...DEFAULT_KEYBINDINGS,
        unstageAll: { ...DEFAULT_KEYBINDINGS.stageAll! },
      },
    });
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.stageAll!), ctx);
    expect(ctx.stageAll).toHaveBeenCalledTimes(1);
    expect(ctx.unstageAll).toHaveBeenCalledTimes(1);
  });
});

describe('handleGlobalKey: Ctrl+Tab', () => {
  it('steps the rotation forward, Shift steps back', () => {
    const ctx = makeCtx();
    handleGlobalKey(key({ ctrlKey: true, key: 'Tab' }), ctx);
    handleGlobalKey(key({ ctrlKey: true, shiftKey: true, key: 'Tab' }), ctx);
    expect(ctx.cycleRotation.mock.calls).toEqual([[1], [-1]]);
  });

  it('ignores auto-repeat but still prevents the default', () => {
    const ctx = makeCtx();
    const e = key({ ctrlKey: true, key: 'Tab', repeat: true });
    handleGlobalKey(e, ctx);
    expect(ctx.cycleRotation).not.toHaveBeenCalled();
    expect(e.preventDefault).toHaveBeenCalled();
  });

  it('works from a text field and even when a component already handled the key', () => {
    const ctx = makeCtx();
    handleGlobalKey(
      key({ ctrlKey: true, key: 'Tab', tag: 'TEXTAREA', defaultPrevented: true }),
      ctx,
    );
    expect(ctx.cycleRotation).toHaveBeenCalledTimes(1);
  });

  it('is not a walk with ⌘ or ⌥ held', () => {
    const ctx = makeCtx();
    handleGlobalKey(key({ ctrlKey: true, metaKey: true, key: 'Tab' }), ctx);
    handleGlobalKey(key({ ctrlKey: true, altKey: true, key: 'Tab' }), ctx);
    expect(ctx.cycleRotation).not.toHaveBeenCalled();
  });
});

describe('handleGlobalKey: who gets the key first', () => {
  it('a key a component already handled runs no shortcut', () => {
    const ctx = makeCtx();
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.openSettings!, { defaultPrevented: true }), ctx);
    expect(ctx.toggleSettings).not.toHaveBeenCalled();
  });

  it('…unless xterm handled it: the terminal keeps the ⌘ chords', () => {
    const ctx = makeCtx();
    handleGlobalKey(
      chord(DEFAULT_KEYBINDINGS.openSettings!, { defaultPrevented: true, inXterm: true }),
      ctx,
    );
    expect(ctx.toggleSettings).toHaveBeenCalledTimes(1);
  });

  it('typing in an input or textarea runs no app binding', () => {
    for (const tag of ['INPUT', 'TEXTAREA']) {
      const ctx = makeCtx();
      handleGlobalKey(chord(DEFAULT_KEYBINDINGS.openSettings!, { tag }), ctx);
      handleGlobalKey(chord(DEFAULT_KEYBINDINGS.newTask!, { tag }), ctx);
      expect(ctx.toggleSettings).not.toHaveBeenCalled();
      expect(ctx.newTask).not.toHaveBeenCalled();
    }
  });

  it('on macOS the shell chords (sidebar, inspector, find task) work from a text field with ⌘', () => {
    const ctx = makeCtx({ isMac: true });
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.toggleSidebar!, { tag: 'TEXTAREA' }), ctx);
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.toggleInspector!, { tag: 'INPUT' }), ctx);
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.findTask!, { tag: 'INPUT' }), ctx);
    expect(ctx.toggleSidebar).toHaveBeenCalledTimes(1);
    expect(ctx.toggleInspector).toHaveBeenCalledTimes(1);
    expect(ctx.toggleTaskFinder).toHaveBeenCalledTimes(1);
  });

  it('off macOS they do not (Ctrl in a field is text editing)', () => {
    const ctx = makeCtx({ isMac: false });
    const b = DEFAULT_KEYBINDINGS.toggleSidebar!;
    handleGlobalKey(
      key({ ctrlKey: b.mod, shiftKey: b.shift, altKey: b.alt, key: b.key, tag: 'INPUT' }),
      ctx,
    );
    expect(ctx.toggleSidebar).not.toHaveBeenCalled();
  });

  it('a shell chord stops there: nothing after it runs', () => {
    const ctx = makeCtx({
      keybindings: {
        ...DEFAULT_KEYBINDINGS,
        openSettings: { ...DEFAULT_KEYBINDINGS.toggleSidebar! },
      },
    });
    handleGlobalKey(chord(DEFAULT_KEYBINDINGS.toggleSidebar!), ctx);
    expect(ctx.toggleSidebar).toHaveBeenCalledTimes(1);
    expect(ctx.toggleSettings).not.toHaveBeenCalled();
  });
});

describe('handleGlobalKey: Escape closes only the top-most open thing', () => {
  const esc = () => chord(DEFAULT_KEYBINDINGS.closeDiff!);
  const layers: Array<[Partial<GlobalKeyContext>, keyof Actions]> = [
    [{ remoteControlOpen: true }, 'closeRemoteControl'],
    [{ deleteTaskOpen: true }, 'closeDeleteTask'],
    [{ deleteProjectOpen: true }, 'closeDeleteProject'],
    [{ editorShown: vi.fn(() => true) }, 'closeEditor'],
    [{ commitGraphOpen: true }, 'closeCommitGraph'],
    [{ settingsOpen: true }, 'closeSettings'],
    [{ taskModalClosable: true }, 'closeTaskModal'],
    [{ addProjectOpen: true }, 'closeAddProject'],
  ];

  it.each(layers.map(([, a], i) => [a, i] as const))('%s when it is the top one open', (_, i) => {
    // Everything from layer i down is open; only layer i closes.
    const open = Object.assign({}, ...layers.slice(i).map(([s]) => s));
    const ctx = makeCtx(open);
    const e = esc();
    handleGlobalKey(e, ctx);
    expect(ctx[layers[i]![1]]).toHaveBeenCalledTimes(1);
    for (const [, other] of layers)
      if (other !== layers[i]![1]) expect(ctx[other]).not.toHaveBeenCalled();
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
  });

  it('with nothing open Escape is left alone', () => {
    const ctx = makeCtx();
    const e = esc();
    handleGlobalKey(e, ctx);
    expect(e.preventDefault).not.toHaveBeenCalled();
  });

  it('reads whether the editor shows at the key, not before', () => {
    const editorShown = vi.fn(() => false);
    const ctx = makeCtx({ editorShown, settingsOpen: true });
    handleGlobalKey(esc(), ctx);
    expect(editorShown).toHaveBeenCalledTimes(1);
    expect(ctx.closeSettings).toHaveBeenCalled();
  });
});

describe('handleGlobalKey: ⌘digit jumps', () => {
  it('⌘1…9 jumps to the active project’s task by index, within range', () => {
    const ctx = makeCtx({ taskCount: 3 });
    handleGlobalKey(key({ metaKey: true, key: '3' }), ctx);
    handleGlobalKey(key({ metaKey: true, key: '4' }), ctx);
    expect(ctx.jumpToTask.mock.calls).toEqual([[2]]);
  });

  it('⌘⇧1…9 jumps to a project by its physical digit, within range', () => {
    const ctx = makeCtx({ projectCount: 2 });
    handleGlobalKey(key({ metaKey: true, shiftKey: true, key: '!', code: 'Digit2' }), ctx);
    handleGlobalKey(key({ metaKey: true, shiftKey: true, key: '#', code: 'Digit3' }), ctx);
    expect(ctx.jumpToProject.mock.calls).toEqual([[1]]);
    expect(ctx.jumpToTask).not.toHaveBeenCalled();
  });

  it('⌘0 and Ctrl+digit jump nowhere', () => {
    const ctx = makeCtx({ taskCount: 9, projectCount: 9 });
    handleGlobalKey(key({ metaKey: true, key: '0' }), ctx);
    handleGlobalKey(key({ ctrlKey: true, key: '1' }), ctx);
    expect(ctx.jumpToTask).not.toHaveBeenCalled();
    expect(ctx.jumpToProject).not.toHaveBeenCalled();
  });
});

describe('TaskCycle (Ctrl+Tab MRU)', () => {
  it('MRU order follows selection', () => {
    const c = new TaskCycle();
    for (const id of ['a', 'b', 'c', 'a']) c.viewed(id);
    expect(c.order()).toEqual(['a', 'c', 'b']);
  });

  it('a single tap lands on the last-viewed task, a second tap toggles back', () => {
    const c = new TaskCycle();
    for (const id of ['a', 'b', 'c']) c.viewed(id);
    expect(c.step(['a', 'b', 'c'], 'c', 1)).toBe('b');
    c.commit();
    c.viewed('b');
    expect(c.step(['a', 'b', 'c'], 'b', 1)).toBe('c');
  });

  it('a held walk goes deeper and wraps; only the landing task moves to the front', () => {
    const c = new TaskCycle();
    for (const id of ['a', 'b', 'c']) c.viewed(id);
    const all = ['a', 'b', 'c'];
    expect(c.step(all, 'c', 1)).toBe('b');
    c.viewed('b'); // the preview's selection does not reorder mid-walk
    expect(c.step(all, 'b', 1)).toBe('a');
    expect(c.step(all, 'a', 1)).toBe('c');
    expect(c.step(all, 'c', -1)).toBe('a');
    expect(c.cycling).toBe(true);
    c.commit();
    expect(c.cycling).toBe(false);
    expect(c.order()).toEqual(['a', 'c', 'b']);
  });

  it('with fewer than two eligible tasks there is no walk', () => {
    const c = new TaskCycle();
    c.viewed('a');
    expect(c.step(['a'], 'a', 1)).toBeUndefined();
    expect(c.cycling).toBe(false);
  });

  it('an active task outside the rotation: the first step lands on the most recent', () => {
    const c = new TaskCycle();
    for (const id of ['a', 'b', 'x']) c.viewed(id);
    expect(c.step(['a', 'b'], 'x', 1)).toBe('b');
  });

  it('tasks never viewed sort after viewed ones, in rotation order', () => {
    const c = new TaskCycle();
    c.viewed('b');
    expect(c.step(['n1', 'b', 'n2'], 'b', 1)).toBe('n1');
    expect(c.step(['n1', 'b', 'n2'], 'n1', 1)).toBe('n2');
  });

  it('commit without a walk changes nothing', () => {
    const c = new TaskCycle();
    c.viewed('a');
    c.commit();
    expect(c.order()).toEqual(['a']);
  });
});

describe('bindCycleCommit', () => {
  function fakeWindow() {
    const listeners = new Map<string, Set<(e: unknown) => void>>();
    return {
      listeners,
      addEventListener: vi.fn((type: string, fn: (e: unknown) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: (e: unknown) => void) => {
        listeners.get(type)?.delete(fn);
      }),
      fire(type: string, e: unknown = {}) {
        for (const fn of listeners.get(type) ?? []) fn(e);
      },
    };
  }

  it('commits on Control keyup and on blur, not on other keys', () => {
    const w = fakeWindow();
    const commit = vi.fn();
    bindCycleCommit(w as unknown as Window, commit);
    w.fire('keyup', { key: 'Shift' });
    expect(commit).not.toHaveBeenCalled();
    w.fire('keyup', { key: 'Control' });
    w.fire('blur');
    expect(commit).toHaveBeenCalledTimes(2);
  });

  it('cleanup removes the keyup listener', () => {
    const w = fakeWindow();
    const commit = vi.fn();
    bindCycleCommit(w as unknown as Window, commit)();
    w.fire('keyup', { key: 'Control' });
    expect(commit).not.toHaveBeenCalled();
  });

  it("Today: cleanup removes 'blur-sm', not 'blur', so the blur listener leaks", () => {
    const w = fakeWindow();
    const commit = vi.fn();
    bindCycleCommit(w as unknown as Window, commit)();
    expect(w.removeEventListener).toHaveBeenCalledWith('blur-sm', commit);
    w.fire('blur');
    expect(commit).toHaveBeenCalledTimes(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreModule } from '../../platform';
import { createMemoryStorage } from '../../platform';

// What the stores behind the boot order import that Node cannot load (xterm, Monaco, sonner, audio).
vi.mock('@renderer/features/editor/models', () => ({
  anyDirty: () => false,
  anyDirtyUnder: () => false,
  dirtyVersion: () => 0,
  isDirty: () => false,
  onWorkingModel: () => () => {},
  releaseRetained: vi.fn(),
  retain: vi.fn(),
  subscribeDirty: () => () => {},
  workingUri: (path: string) => path,
}));
vi.mock('@renderer/features/editor/monaco-workers', () => ({ monaco: {} }));
vi.mock('@renderer/features/editor/linkOpener', () => ({
  editorOpener: vi.fn(),
  installLinkOpener: vi.fn(),
}));
vi.mock('@renderer/features/terminal/engine/SessionRegistry', () => ({
  sessionRegistry: {
    dispose: vi.fn(),
    disposeTaskServices: vi.fn(),
    restartAllForTask: vi.fn(),
    setAllTerminalThemes: vi.fn(),
    setAllTerminalFonts: vi.fn(),
    setKeptReady: vi.fn(),
  },
}));
vi.mock('@renderer/platform/toast', () => ({
  toast: { info: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn() },
  setToastPolicy: vi.fn(),
}));
// The ports wizard's toast view (sonner, React).
vi.mock('@renderer/features/ports/views', () => ({ WizardScreen: () => null }));
// The layout's drawer opener (the terminal's views, xterm).
vi.mock('@renderer/features/terminal/views', () => ({ expandShellDrawer: vi.fn() }));
vi.mock('@renderer/features/editor/views', () => ({ loadEditorGroups: vi.fn() }));
vi.mock('@renderer/platform/sounds', () => ({
  playNotificationSound: vi.fn(),
  playPeonSound: vi.fn(),
}));

/**
 * A window that records everything a module can do to the outside: each
 * bridge method called, each subscription and whether it was undone, each
 * `localStorage` access and window listener.
 */
function installWindow(
  seed: Record<string, string> = {},
  bridge: Record<string, (...args: never[]) => unknown> = {},
) {
  const calls: string[] = [];
  const subscriptions: Array<{ name: string; undone: number }> = [];
  const electronAPI = new Proxy(
    {},
    {
      get: (_target, name) => {
        if (typeof name !== 'string') return undefined;
        if (bridge[name]) return bridge[name];
        return (...args: unknown[]) => {
          const byChannel =
            name === 'invoke' || name === 'send' ? bridge[String(args[0])] : undefined;
          if (byChannel) return (byChannel as (...a: unknown[]) => unknown)(...args.slice(1));
          calls.push(name);
          if (name === 'on' || /^on[A-Z]/.test(name)) {
            const subscription = {
              name: name === 'on' ? `on ${String(args[0])}` : name,
              undone: 0,
            };
            subscriptions.push(subscription);
            return () => void subscription.undone++;
          }
          return Promise.resolve({ success: false, error: 'test' });
        };
      },
    },
  );
  const memory = createMemoryStorage();
  for (const [name, value] of Object.entries(seed)) memory.setItem(name, value);
  const localStorage = {
    getItem: vi.fn(memory.getItem),
    setItem: vi.fn(memory.setItem),
    removeItem: vi.fn(memory.removeItem),
  };
  const listeners = new Map<string, Set<unknown>>();
  const window = {
    electronAPI,
    localStorage,
    addEventListener: vi.fn((type: string, listener: unknown) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    }),
    removeEventListener: vi.fn((type: string, listener: unknown) => {
      listeners.get(type)?.delete(listener);
    }),
    // The OS appearance, which the theme follows: listened to like the window.
    matchMedia: () => ({
      matches: false,
      addEventListener: (type: string, listener: unknown) =>
        window.addEventListener(`media:${type}`, listener),
      removeEventListener: (type: string, listener: unknown) =>
        window.removeEventListener(`media:${type}`, listener),
    }),
  };
  vi.stubGlobal('window', window);
  vi.stubGlobal('document', {
    documentElement: { classList: { toggle: vi.fn() }, style: { setProperty: vi.fn() } },
    hasFocus: () => true,
    // The clock listens for visibility here (review's PR poll ticks from boot).
    addEventListener: (type: string, listener: unknown) =>
      window.addEventListener(`document:${type}`, listener),
    removeEventListener: (type: string, listener: unknown) =>
      window.removeEventListener(`document:${type}`, listener),
  });
  const windowListeners = () => [...listeners.values()].reduce((n, set) => n + set.size, 0);
  const live = () => subscriptions.filter((s) => s.undone === 0).map((s) => s.name);
  return { calls, subscriptions, live, localStorage, window, windowListeners };
}

/** A fresh copy of the boot module and everything behind it. */
async function freshBoot() {
  vi.resetModules();
  return import('../boot');
}

function recorded(log: string[], name: string, after?: string[]): StoreModule {
  return {
    name,
    after,
    init: ({ add }) => {
      log.push(`init ${name}`);
      add(() => log.push(`stop ${name}`));
    },
  };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Each test imports every BOOT_ORDER module cold (`freshBoot`), past the 5 s default on a loaded machine.
describe('boot', { timeout: 30_000 }, () => {
  it('boot runs inits in order and teardown in reverse', async () => {
    installWindow();
    const { boot, startedModules } = await freshBoot();
    const log: string[] = [];
    const stop = boot([recorded(log, 'a'), recorded(log, 'b', ['a']), recorded(log, 'c', ['b'])]);
    expect(log).toEqual(['init a', 'init b', 'init c']);
    expect(startedModules()).toEqual(['a', 'b', 'c']);
    stop();
    expect(startedModules()).toEqual([]);
    expect(log.slice(3)).toEqual(['stop c', 'stop b', 'stop a']);
    // The teardown is idempotent.
    stop();
    expect(log).toHaveLength(6);
  });

  it('boot twice without teardown throws', async () => {
    installWindow();
    const { boot } = await freshBoot();
    const log: string[] = [];
    boot([recorded(log, 'a')]);
    expect(() => boot([recorded(log, 'a')])).toThrow(/already booted/);
    expect(log).toEqual(['init a']);
  });

  it('boot after teardown works again', async () => {
    installWindow();
    const { boot } = await freshBoot();
    const log: string[] = [];
    boot([recorded(log, 'a')])();
    boot([recorded(log, 'a')])();
    expect(log).toEqual(['init a', 'stop a', 'init a', 'stop a']);
  });

  it('a list out of order is refused before anything runs', async () => {
    installWindow();
    const { boot, orderProblems } = await freshBoot();
    const log: string[] = [];
    const wrong = [recorded(log, 'b', ['a']), recorded(log, 'a'), recorded(log, 'a')];
    expect(orderProblems(wrong)).toEqual(['b must come after a', 'a is listed twice']);
    expect(() => boot(wrong)).toThrow(/b must come after a/);
    expect(log).toEqual([]);
    // Refused, not booted: a right list still boots.
    boot([recorded(log, 'a')]);
    expect(log).toEqual(['init a']);
  });

  it('every module in BOOT_ORDER has its after earlier in the list', async () => {
    installWindow();
    const { BOOT_ORDER, GALLERY_ORDER, orderProblems } = await freshBoot();
    expect(orderProblems(BOOT_ORDER)).toEqual([]);
    expect(orderProblems(GALLERY_ORDER)).toEqual([]);
    expect(BOOT_ORDER.map((m) => m.name)).toEqual([
      'platform',
      'settings',
      'projects',
      'keyboard',
      'runtime',
      'settingsSync',
      'ide',
      'terminal',
      'files',
      'git',
      'comments',
      'commentRanges',
      'review',
      'reviewCheckout',
      'issues',
      'editor',
      'links',
      'editorWorkspace',
      'workspaceHost',
      'layout',
      'taskSidebar',
      'tasks',
      'taskSession',
      'sessions',
      'taskSwitcher',
      'projectCommands',
      'palette',
      'systemHealth',
      'ports',
      'memory',
      'agent',
      'appUpdate',
      'claudeUpdate',
      'limitsExpected',
      'tokenStats',
      'control',
      'notifications',
      'wizardToasts',
      'shellCommands',
      'menu',
    ]);
  });

  it('importing every module in BOOT_ORDER has no side effect', async () => {
    vi.useFakeTimers();
    try {
      const outside = installWindow({ theme: 'light', activeTaskId: 't1' });
      const { BOOT_ORDER } = await freshBoot();
      expect(BOOT_ORDER.length).toBeGreaterThan(0);
      expect(outside.calls).toEqual([]);
      expect(outside.localStorage.getItem).not.toHaveBeenCalled();
      expect(outside.localStorage.setItem).not.toHaveBeenCalled();
      expect(outside.localStorage.removeItem).not.toHaveBeenCalled();
      expect(outside.window.addEventListener).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('an init that throws is reported with its module name and the next module still inits', async () => {
    const telemetryException = vi.fn((_report: unknown) => Promise.resolve({ success: true }));
    installWindow({}, { 'telemetry:exception': telemetryException });
    const { boot, startedModules } = await freshBoot();
    const log: string[] = [];
    const broken: StoreModule = {
      name: 'broken',
      after: ['a'],
      init: () => {
        throw new TypeError('no bridge');
      },
    };
    const stop = boot([recorded(log, 'a'), broken, recorded(log, 'c', ['broken'])]);
    expect(log).toEqual(['init a', 'init c']);
    expect(startedModules()).toEqual(['a', 'c']);
    expect(telemetryException).toHaveBeenCalledTimes(1);
    expect(telemetryException).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'boot',
        module: 'broken',
        name: 'TypeError',
        message: 'no bridge',
      }),
    );
    // Only what started is stopped.
    stop();
    expect(log.slice(2)).toEqual(['stop c', 'stop a']);
  });

  it("reports a failed call in an init with its code, and no other error's", async () => {
    const telemetryException = vi.fn((_report: unknown) => Promise.resolve({ success: true }));
    installWindow({}, { 'telemetry:exception': telemetryException });
    const { boot } = await freshBoot();
    const failing = (name: string, error: Error): StoreModule => ({
      name,
      init: () => {
        throw error;
      },
    });
    boot([
      failing(
        'call',
        Object.assign(new Error('no such task'), { name: 'IpcFailure', code: 'NOT_FOUND' }),
      ),
      failing('uncoded', Object.assign(new Error('y'), { name: 'IpcFailure' })),
      failing('other', Object.assign(new Error('x'), { code: 'ENOENT' })),
    ]);
    expect(telemetryException.mock.calls.map(([report]) => report)).toEqual([
      expect.objectContaining({ module: 'call', name: 'IpcFailure', code: 'NOT_FOUND' }),
      expect.objectContaining({ module: 'uncoded', name: 'IpcFailure', code: undefined }),
      expect.objectContaining({ name: 'Error', code: undefined }),
    ]);
  });

  it('an init that throws half way leaves nothing behind', async () => {
    installWindow();
    const { boot, startedModules } = await freshBoot();
    const log: string[] = [];
    const half: StoreModule = {
      name: 'half',
      init: ({ add }) => {
        add(() => log.push('undo first'));
        add(() => log.push('undo second'));
        throw new Error('third subscription failed');
      },
    };
    const stop = boot([half, recorded(log, 'next', ['half'])]);
    // What it had started is undone at once, last first; the next module still starts.
    expect(log).toEqual(['undo second', 'undo first', 'init next']);
    expect(startedModules()).toEqual(['next']);
    stop();
    expect(log.slice(3)).toEqual(['stop next']);
  });

  it('a teardown that throws does not keep the others from running', async () => {
    installWindow();
    const { boot } = await freshBoot();
    const log: string[] = [];
    const sticky: StoreModule = {
      name: 'sticky',
      init: ({ add }) =>
        add(() => {
          throw new Error('stuck');
        }),
    };
    boot([recorded(log, 'a'), sticky])();
    expect(log).toEqual(['init a', 'stop a']);
  });

  it('BOOT_ORDER subscribes once per boot and its teardown undoes every subscription', async () => {
    const outside = installWindow();
    const { boot } = await freshBoot();

    const stop = boot();
    expect(console.error).not.toHaveBeenCalled(); // every module started
    const first = outside.live().sort();
    expect(first.length).toBeGreaterThan(0);
    expect(new Set(first).size).toBe(first.length); // one handler per channel
    // error, unhandledrejection, the OS appearance, the keyboard's two keydowns (capture
    // and bubble), the focus tracker's keydown, pointerdown, focusin and focusout, Ctrl+Tab's keyup and blur,
    // the clock's focus, blur and visibility (review's PR poll ticks from boot), the
    // PR poll's own focus (the review reloads on it), and system health's focus (a
    // memory warning waits for it), the reveal key's keydown, keyup, pointerdown and blur,
    // and the layout's resize (the sidebars give way to a narrow window)
    expect(outside.windowListeners()).toBe(21);

    stop();
    expect(outside.live()).toEqual([]);
    expect(outside.subscriptions.every((s) => s.undone === 1)).toBe(true);
    expect(outside.windowListeners()).toBe(0);

    // A second boot after teardown ends in the same state (rule 6).
    boot();
    expect(outside.live().sort()).toEqual(first);
    expect(outside.windowListeners()).toBe(21);
  });
});

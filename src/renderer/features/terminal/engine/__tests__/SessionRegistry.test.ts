import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { KEPT_READY_MIN } from '@renderer/state/settings';
import '../SessionRegistry';

const { FakeSession } = vi.hoisted(() => {
  /** A recording stand-in for TerminalSessionManager: the registry reads only
   *  these flags and calls only these methods. */
  class FakeSession {
    static created: FakeSession[] = [];
    readonly id: string;
    isShown = false;
    isBusy = false;
    isLive = false;
    isTaskPane: boolean;
    calls: string[] = [];
    restart = vi.fn(async () => {
      this.calls.push('restart');
    });
    constructor(
      readonly opts: Record<string, unknown> & {
        id: string;
        onShown?: () => void;
        onLive?: () => void;
      },
    ) {
      this.id = opts.id;
      this.isTaskPane = !opts.shellOnly && !opts.mainOwned;
      FakeSession.created.push(this);
    }
    attach = vi.fn(async (container: unknown) => {
      this.calls.push('attach');
      this.isShown = true;
      void container;
    });
    detach = vi.fn(() => {
      this.calls.push('detach');
      this.isShown = false;
    });
    dispose = vi.fn(() => this.calls.push('dispose'));
    focus = vi.fn();
    setTerminalTheme = vi.fn();
    setTerminalFont = vi.fn();
    /** The pane mounted: what TerminalSessionManager.attach reports. */
    show() {
      this.isShown = true;
      this.opts.onShown?.();
    }
    hide() {
      this.isShown = false;
    }
    /** Connected to its PTY: what TerminalSessionManager reports. */
    goLive() {
      this.isLive = true;
      this.opts.onLive?.();
    }
  }
  return { FakeSession };
});
type FakeSession = InstanceType<typeof FakeSession>;

vi.mock('../TerminalSessionManager', () => ({ TerminalSessionManager: FakeSession }));

type Registry = (typeof import('../SessionRegistry'))['sessionRegistry'];
let registry: Registry;
let api: {
  'pty:listForTask': ReturnType<typeof vi.fn>;
  'pty:restartSession': ReturnType<typeof vi.fn>;
};

beforeEach(async () => {
  FakeSession.created = [];
  api = {
    'pty:listForTask': vi.fn(async () => ({ success: true, data: [] as string[] })),
    'pty:restartSession': vi.fn(async () => ({ success: true })),
  };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: withChannels(api) };
  vi.resetModules();
  registry = (await import('../SessionRegistry')).sessionRegistry;
});
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

const fake = (id: string) => registry.get(id) as unknown as FakeSession;
const container = {} as HTMLElement;

describe('SessionRegistry: one session per id', () => {
  it('getOrCreate makes a session once and returns it after', () => {
    const a = registry.getOrCreate({ id: 't1', cwd: '/w' });
    const b = registry.getOrCreate({ id: 't1', cwd: '/other' });
    expect(a).toBe(b);
    expect(FakeSession.created).toHaveLength(1);
    expect(FakeSession.created[0]!.opts.cwd).toBe('/w');
  });

  it('a new session takes the current theme unless the pane names one', () => {
    registry.setAllTerminalThemes('dracula', false);
    registry.getOrCreate({ id: 'a', cwd: '/w' });
    registry.getOrCreate({ id: 'b', cwd: '/w', themeId: 'nord' });
    expect(FakeSession.created[0]!.opts).toMatchObject({ isDark: false, themeId: 'dracula' });
    expect(FakeSession.created[1]!.opts).toMatchObject({ isDark: false, themeId: 'nord' });
  });

  it('starts dark with the default theme', () => {
    registry.getOrCreate({ id: 'a', cwd: '/w' });
    expect(FakeSession.created[0]!.opts).toMatchObject({ isDark: true, themeId: 'default' });
  });

  it('passes the pane options through', () => {
    registry.getOrCreate({
      id: 'shell:t1',
      cwd: '/w',
      shellOnly: true,
      mainOwned: false,
    });
    expect(FakeSession.created[0]!.opts).toMatchObject({
      id: 'shell:t1',
      cwd: '/w',
      shellOnly: true,
      mainOwned: false,
    });
  });

  it('attach creates if needed and attaches into the container', () => {
    const s = registry.attach({ id: 't1', cwd: '/w', container });
    expect(fake('t1')).toBe(s);
    expect(fake('t1').attach).toHaveBeenCalledWith(container);
  });

  it('detach detaches but keeps the session; an unknown id is a no-op', () => {
    registry.attach({ id: 't1', cwd: '/w', container });
    registry.detach('t1');
    registry.detach('nope');
    expect(fake('t1').detach).toHaveBeenCalledTimes(1);
    expect(registry.has('t1')).toBe(true);
  });
});

describe('SessionRegistry: activity listeners', () => {
  it('a listener added before the session exists hears it once it does', () => {
    const heard: string[] = [];
    registry.onActivity('t1', (a) => heard.push(a));
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    (FakeSession.created[0]!.opts.onActivity as (a: string) => void)('output');
    expect(heard).toEqual(['output']);
  });

  it('only the session’s own listeners hear it, and unsubscribing stops them', () => {
    const t1: string[] = [];
    const t2: string[] = [];
    const off = registry.onActivity('t1', (a) => t1.push(a));
    registry.onActivity('t2', (a) => t2.push(a));
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    const emit = FakeSession.created[0]!.opts.onActivity as (a: string) => void;
    emit('fit');
    off();
    emit('output');
    expect(t1).toEqual(['fit']);
    expect(t2).toEqual([]);
  });
});

describe('SessionRegistry: dispose', () => {
  it('dispose disposes and forgets the session', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    const s = fake('t1');
    registry.dispose('t1');
    expect(s.dispose).toHaveBeenCalledTimes(1);
    expect(registry.has('t1')).toBe(false);
  });

  it('dispose then getOrCreate makes a fresh session', async () => {
    const first = registry.getOrCreate({ id: 't1', cwd: '/w' });
    registry.dispose('t1');
    const second = registry.getOrCreate({ id: 't1', cwd: '/w' });
    expect(second).not.toBe(first);
  });

  it("disposeTaskShells takes a task's shell and its tabs, and leaves t10's and the agent", () => {
    for (const id of ['t1', 'shell:t1', 'shell:t1:t2', 'shell:t10', 'service:t1:web']) {
      registry.getOrCreate({ id, cwd: '/w', shellOnly: id !== 't1' });
    }
    registry.disposeTaskShells('t1');
    expect(registry.has('shell:t1') || registry.has('shell:t1:t2')).toBe(false);
    expect(['shell:t10', 't1', 'service:t1:web'].every((id) => registry.has(id))).toBe(true);
  });

  it("disposeTaskServices takes a task's run and logs tabs, and leaves t10's and its shell", () => {
    for (const id of ['shell:t1', 'service:t1:web', 'service:t1:web:logs', 'service:t10:web']) {
      registry.getOrCreate({
        id,
        cwd: '/w',
        shellOnly: true,
        mainOwned: id.startsWith('service:'),
      });
    }
    registry.disposeTaskServices('t1');
    expect(registry.has('service:t1:web') || registry.has('service:t1:web:logs')).toBe(false);
    expect(registry.has('service:t10:web') && registry.has('shell:t1')).toBe(true);
  });
});

describe('SessionRegistry: kept terminals (eviction)', () => {
  /** Views task panes in turn, each hidden again before the next. */
  function viewInTurn(ids: string[]) {
    for (const id of ids) {
      registry.getOrCreate({ id, cwd: '/w' });
      fake(id).show();
      fake(id).hide();
    }
  }

  it('disposes the least recently viewed past the count', () => {
    registry.setKeptReady(2);
    viewInTurn(['a', 'b', 'c']);
    expect(registry.has('a')).toBe(false);
    expect(registry.has('b') && registry.has('c')).toBe(true);
  });

  it('viewing again moves a terminal to the front', () => {
    registry.setKeptReady(2);
    viewInTurn(['a', 'b', 'a', 'c']);
    expect(registry.has('a')).toBe(true);
    expect(registry.has('b')).toBe(false);
  });

  it('keeps a shown and a busy terminal past the count', () => {
    registry.setKeptReady(2);
    registry.getOrCreate({ id: 'shown', cwd: '/w' });
    fake('shown').show();
    viewInTurn(['busy']);
    fake('busy').isBusy = true;
    viewInTurn(['x', 'y']);
    expect(registry.has('shown')).toBe(true);
    expect(registry.has('busy')).toBe(true);
  });

  it('a held terminal goes on a later pass once it is free', () => {
    registry.setKeptReady(2);
    viewInTurn(['a']);
    fake('a').isBusy = true;
    viewInTurn(['b', 'c']);
    expect(registry.has('a')).toBe(true);
    fake('a').isBusy = false;
    viewInTurn(['d']);
    expect(registry.has('a')).toBe(false);
  });

  it('lowering kept-ready evicts at once', () => {
    registry.setKeptReady(5);
    viewInTurn(['a', 'b', 'c', 'd']);
    expect(FakeSession.created.some((s) => s.dispose.mock.calls.length > 0)).toBe(false);
    registry.setKeptReady(2);
    expect(registry.has('a') || registry.has('b')).toBe(false);
    expect(registry.has('c') && registry.has('d')).toBe(true);
  });

  it('clamps the count into its range', () => {
    registry.setKeptReady(0);
    viewInTurn(['a', 'b', 'c']);
    const kept = ['a', 'b', 'c'].filter((id) => registry.has(id));
    expect(kept).toHaveLength(KEPT_READY_MIN);
  });

  it('only task panes count: shells and service tabs are never evicted by recency', () => {
    registry.setKeptReady(2);
    registry.getOrCreate({ id: 'shell:a', cwd: '/w', shellOnly: true });
    registry.getOrCreate({ id: 'service:a:web', cwd: '/w', shellOnly: true, mainOwned: true });
    fake('shell:a').show();
    fake('service:a:web').show();
    fake('shell:a').hide();
    fake('service:a:web').hide();
    viewInTurn(['a', 'b', 'c']);
    expect(registry.has('shell:a') && registry.has('service:a:web')).toBe(true);
  });

  it('a session not yet shown is not in the recency list, so eviction never takes it', () => {
    registry.setKeptReady(2);
    registry.getOrCreate({ id: 'pending', cwd: '/w' });
    viewInTurn(['a', 'b', 'c']);
    expect(registry.has('pending')).toBe(true);
  });

  it('a disposed terminal leaves the recency list', async () => {
    registry.setKeptReady(2);
    viewInTurn(['a', 'b']);
    registry.dispose('a');
    viewInTurn(['c']);
    expect(registry.has('b')).toBe(true);
  });
});

describe('SessionRegistry: restarts', () => {
  it('restartAllForTask asks main for the agent and shell PTYs and restarts the mounted ones', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    registry.getOrCreate({ id: 'shell:t1', cwd: '/w', shellOnly: true });
    registry.getOrCreate({ id: 'service:t1:web', cwd: '/w', shellOnly: true, mainOwned: true });
    api['pty:listForTask'].mockResolvedValue({ success: true, data: ['t1', 'shell:t1', 'gone'] });
    await registry.restartAllForTask('t1');
    expect(api['pty:listForTask']).toHaveBeenCalledWith('t1', {
      kinds: ['agent', 'bridge', 'shell'],
    });
    expect(fake('t1').restart).toHaveBeenCalledTimes(1);
    expect(fake('shell:t1').restart).toHaveBeenCalledTimes(1);
    expect(fake('service:t1:web').restart).not.toHaveBeenCalled();
  });

  it('restartAllForTask has main restart a session that shows as a conversation', async () => {
    api['pty:listForTask'].mockResolvedValue({ success: true, data: ['t1'] });
    await registry.restartAllForTask('t1');
    expect(api['pty:restartSession']).toHaveBeenCalledWith('t1');
  });

  it('restartAllForTask restarts nothing when main fails', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    api['pty:listForTask'].mockResolvedValue({ success: false, error: 'x' });
    await registry.restartAllForTask('t1');
    expect(fake('t1').restart).not.toHaveBeenCalled();
  });

  it('restartAgent restarts a mounted session in place', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    await registry.restartAgent('t1');
    expect(fake('t1').restart).toHaveBeenCalledTimes(1);
    expect(api['pty:restartSession']).not.toHaveBeenCalled();
  });

  it('restartAgent without a session has main restart it', async () => {
    await registry.restartAgent('t1');
    expect(api['pty:restartSession']).toHaveBeenCalledWith('t1');
  });

  it('restartAgent without a session leaves a refusal to main, which tells of it', async () => {
    api['pty:restartSession'].mockResolvedValueOnce({
      success: false,
      error: 'no room',
      code: 'UNAVAILABLE',
    });
    await expect(registry.restartAgent('t1')).resolves.toBeUndefined();
  });
});

describe('SessionRegistry: theme and font fan-out', () => {
  it('a theme change reaches every session and new ones', () => {
    registry.getOrCreate({ id: 'a', cwd: '/w' });
    registry.setAllTerminalThemes('nord', false);
    expect(fake('a').setTerminalTheme).toHaveBeenCalledWith('nord', false);
  });

  it('a font change reaches every session', () => {
    registry.getOrCreate({ id: 'a', cwd: '/w' });
    registry.getOrCreate({ id: 'b', cwd: '/w' });
    registry.setAllTerminalFonts('Menlo');
    expect(fake('a').setTerminalFont).toHaveBeenCalledWith('Menlo');
    expect(fake('b').setTerminalFont).toHaveBeenCalledWith('Menlo');
  });
});

describe('SessionRegistry: whenLive', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('resolves at once with a session already live', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    fake('t1').isLive = true;
    await expect(registry.whenLive('t1', 1000)).resolves.toBe(fake('t1'));
  });

  it('waits for a session created and connected after the call', async () => {
    const live = registry.whenLive('t1', 1000);
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    fake('t1').goLive();
    await expect(live).resolves.toBe(fake('t1'));
  });

  it('resolves null when no session connects in time, and ignores a later one', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    const live = registry.whenLive('t1', 1000);
    vi.advanceTimersByTime(1000);
    fake('t1').goLive();
    await expect(live).resolves.toBeNull();
  });

  it("another session going live doesn't settle it", async () => {
    let settled = false;
    void registry.whenLive('t1', 1000).then(() => (settled = true));
    registry.getOrCreate({ id: 't2', cwd: '/w' });
    fake('t2').goLive();
    await Promise.resolve();
    expect(settled).toBe(false);
  });
});

describe('SessionRegistry: focusActive', () => {
  function shown(ids: string[]) {
    for (const id of ids) {
      registry.getOrCreate({ id, cwd: '/w', shellOnly: id !== 't1' && id !== 't2' });
      fake(id).show();
    }
  }

  it("focuses the task's shown drawer tab, not its agent or another task's", () => {
    shown(['t1', 'shell:t1:a', 'shell:t2']);
    registry.getOrCreate({ id: 'shell:t1', cwd: '/w', shellOnly: true });
    expect(registry.focusActive('t1', 'drawer')).toBe(true);
    expect(fake('shell:t1:a').focus).toHaveBeenCalledOnce();
    expect(fake('shell:t1').focus).not.toHaveBeenCalled();
    expect(fake('t1').focus).not.toHaveBeenCalled();
    expect(fake('shell:t2').focus).not.toHaveBeenCalled();
  });

  it("focuses the task's agent pane, not its drawer", () => {
    shown(['shell:t1', 't1']);
    expect(registry.focusActive('t1', 'agent')).toBe(true);
    expect(fake('t1').focus).toHaveBeenCalledOnce();
    expect(fake('shell:t1').focus).not.toHaveBeenCalled();
  });

  it('a service tab is a drawer tab', () => {
    shown(['service:t1:web']);
    expect(registry.focusActive('t1', 'drawer')).toBe(true);
  });

  it('false when the terminal is not shown', () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    expect(registry.focusActive('t1', 'agent')).toBe(false);
    expect(registry.focusActive('t1', 'drawer')).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEPT_READY_MIN } from '@renderer/state/settings';

const { FakeSession } = vi.hoisted(() => {
  /** A recording stand-in for TerminalSessionManager: the registry reads only
   *  these flags and calls only these methods. */
  class FakeSession {
    static created: FakeSession[] = [];
    readonly id: string;
    isShown = false;
    isBusy = false;
    isTaskPane: boolean;
    calls: string[] = [];
    restart = vi.fn(async () => {
      this.calls.push('restart');
    });
    constructor(readonly opts: Record<string, unknown> & { id: string; onShown?: () => void }) {
      this.id = opts.id;
      this.isTaskPane = !opts.shellOnly && !opts.isTui;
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
  }
  return { FakeSession };
});
type FakeSession = InstanceType<typeof FakeSession>;

vi.mock('../TerminalSessionManager', () => ({ TerminalSessionManager: FakeSession }));

type Registry = (typeof import('../SessionRegistry'))['sessionRegistry'];
let registry: Registry;
let api: { ptyListForTask: ReturnType<typeof vi.fn>; ptyRestartSession: ReturnType<typeof vi.fn> };

beforeEach(async () => {
  FakeSession.created = [];
  api = {
    ptyListForTask: vi.fn(async () => ({ success: true, data: [] as string[] })),
    ptyRestartSession: vi.fn(async () => ({ success: true })),
  };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: api };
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
      permissionMode: 'acceptEdits',
      shellOnly: true,
      isTui: false,
    });
    expect(FakeSession.created[0]!.opts).toMatchObject({
      id: 'shell:t1',
      cwd: '/w',
      permissionMode: 'acceptEdits',
      shellOnly: true,
      isTui: false,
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
    await registry.dispose('t1');
    expect(s.dispose).toHaveBeenCalledTimes(1);
    expect(registry.has('t1')).toBe(false);
  });

  it('dispose then getOrCreate makes a fresh session', async () => {
    const first = registry.getOrCreate({ id: 't1', cwd: '/w' });
    await registry.dispose('t1');
    const second = registry.getOrCreate({ id: 't1', cwd: '/w' });
    expect(second).not.toBe(first);
  });

  it('disposeByPrefix drops every id starting with the prefix', async () => {
    for (const id of ['shell:t1', 'shell:t1:2', 'shell:t2', 't1']) {
      registry.getOrCreate({ id, cwd: '/w', shellOnly: id.startsWith('shell:') });
    }
    await registry.disposeByPrefix('shell:t1:');
    expect(registry.has('shell:t1:2')).toBe(false);
    expect(registry.has('shell:t1')).toBe(true);
    expect(registry.has('shell:t2')).toBe(true);
  });

  it("disposeTaskShells takes a task's shell and its tabs, and leaves t10's and the agent", async () => {
    for (const id of ['t1', 'shell:t1', 'shell:t1:t2', 'shell:t10']) {
      registry.getOrCreate({ id, cwd: '/w', shellOnly: id.startsWith('shell:') });
    }
    await registry.disposeTaskShells('t1');
    expect(registry.has('shell:t1') || registry.has('shell:t1:t2')).toBe(false);
    expect(registry.has('shell:t10')).toBe(true);
    expect(registry.has('t1')).toBe(true);
  });

  it("names a task's shell shell:<task> and its tabs shell:<task>:<tab>", async () => {
    const { taskShellId } = await import('../SessionRegistry');
    expect(taskShellId('t1')).toBe('shell:t1');
    expect(taskShellId('t1', 't9')).toBe('shell:t1:t9');
  });

  it('disposeAll drops every session', async () => {
    registry.getOrCreate({ id: 'a', cwd: '/w' });
    registry.getOrCreate({ id: 'b', cwd: '/w' });
    await registry.disposeAll();
    expect(registry.has('a') || registry.has('b')).toBe(false);
    expect(FakeSession.created.every((s) => s.dispose.mock.calls.length === 1)).toBe(true);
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
    registry.setKeptReady(2, () => false);
    viewInTurn(['a', 'b', 'c']);
    expect(registry.has('a')).toBe(false);
    expect(registry.has('b') && registry.has('c')).toBe(true);
  });

  it('viewing again moves a terminal to the front', () => {
    registry.setKeptReady(2, () => false);
    viewInTurn(['a', 'b', 'a', 'c']);
    expect(registry.has('a')).toBe(true);
    expect(registry.has('b')).toBe(false);
  });

  it('keeps a shown, a busy and a remote-controlled terminal past the count', () => {
    registry.setKeptReady(2, (id) => id === 'r');
    registry.getOrCreate({ id: 'shown', cwd: '/w' });
    fake('shown').show();
    viewInTurn(['busy']);
    fake('busy').isBusy = true;
    viewInTurn(['r', 'x', 'y']);
    expect(registry.has('shown')).toBe(true);
    expect(registry.has('busy')).toBe(true);
    expect(registry.has('r')).toBe(true);
  });

  it('a held terminal goes on a later pass once it is free', () => {
    registry.setKeptReady(2, () => false);
    viewInTurn(['a']);
    fake('a').isBusy = true;
    viewInTurn(['b', 'c']);
    expect(registry.has('a')).toBe(true);
    fake('a').isBusy = false;
    viewInTurn(['d']);
    expect(registry.has('a')).toBe(false);
  });

  it('lowering kept-ready evicts at once', () => {
    registry.setKeptReady(5, () => false);
    viewInTurn(['a', 'b', 'c', 'd']);
    expect(FakeSession.created.some((s) => s.dispose.mock.calls.length > 0)).toBe(false);
    registry.setKeptReady(2, () => false);
    expect(registry.has('a') || registry.has('b')).toBe(false);
    expect(registry.has('c') && registry.has('d')).toBe(true);
  });

  it('a remote-control change re-applied through setKeptReady releases the terminal', () => {
    let remote = true;
    registry.setKeptReady(2, () => remote);
    viewInTurn(['a', 'b', 'c']);
    expect(registry.has('a')).toBe(true);
    remote = false;
    registry.setKeptReady(2, () => remote);
    expect(registry.has('a')).toBe(false);
  });

  it('clamps the count into its range', () => {
    registry.setKeptReady(0, () => false);
    viewInTurn(['a', 'b', 'c']);
    const kept = ['a', 'b', 'c'].filter((id) => registry.has(id));
    expect(kept).toHaveLength(KEPT_READY_MIN);
  });

  it('only task panes count: shells, TUIs and service tabs are never evicted by recency', () => {
    registry.setKeptReady(2, () => false);
    registry.getOrCreate({ id: 'shell:a', cwd: '/w', shellOnly: true });
    registry.getOrCreate({ id: 'tui:a', cwd: '/w', isTui: true });
    fake('shell:a').show();
    fake('tui:a').show();
    fake('shell:a').hide();
    fake('tui:a').hide();
    viewInTurn(['a', 'b', 'c']);
    expect(registry.has('shell:a') && registry.has('tui:a')).toBe(true);
  });

  it('a session not yet shown is not in the recency list, so eviction never takes it', () => {
    registry.setKeptReady(2, () => false);
    registry.getOrCreate({ id: 'pending', cwd: '/w' });
    viewInTurn(['a', 'b', 'c']);
    expect(registry.has('pending')).toBe(true);
  });

  it('a disposed terminal leaves the recency list', async () => {
    registry.setKeptReady(2, () => false);
    viewInTurn(['a', 'b']);
    await registry.dispose('a');
    viewInTurn(['c']);
    expect(registry.has('b')).toBe(true);
  });
});

describe('SessionRegistry: restarts', () => {
  it('restartAllForTask asks main for the agent and shell PTYs and restarts the mounted ones', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    registry.getOrCreate({ id: 'shell:t1', cwd: '/w', shellOnly: true });
    registry.getOrCreate({ id: 'tui:t1', cwd: '/w', isTui: true });
    api.ptyListForTask.mockResolvedValue({ success: true, data: ['t1', 'shell:t1', 'gone'] });
    await registry.restartAllForTask('t1');
    expect(api.ptyListForTask).toHaveBeenCalledWith('t1', { kinds: ['agent', 'shell'] });
    expect(fake('t1').restart).toHaveBeenCalledTimes(1);
    expect(fake('shell:t1').restart).toHaveBeenCalledTimes(1);
    expect(fake('tui:t1').restart).not.toHaveBeenCalled();
  });

  it('restartAllForTask restarts nothing when main fails', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    api.ptyListForTask.mockResolvedValue({ success: false, error: 'x' });
    await registry.restartAllForTask('t1');
    expect(fake('t1').restart).not.toHaveBeenCalled();
  });

  it('restartAgent restarts a mounted session in place', async () => {
    registry.getOrCreate({ id: 't1', cwd: '/w' });
    await registry.restartAgent('t1');
    expect(fake('t1').restart).toHaveBeenCalledTimes(1);
    expect(api.ptyRestartSession).not.toHaveBeenCalled();
  });

  it('restartAgent without a session has main restart it', async () => {
    await registry.restartAgent('t1');
    expect(api.ptyRestartSession).toHaveBeenCalledWith('t1');
  });
});

describe('SessionRegistry: theme and font fan-out', () => {
  it('a theme change reaches every session and new ones', () => {
    registry.getOrCreate({ id: 'a', cwd: '/w' });
    registry.setAllTerminalThemes('nord', false);
    expect(fake('a').setTerminalTheme).toHaveBeenCalledWith('nord', false);
    registry.setAllThemes(true);
    expect(fake('a').setTerminalTheme).toHaveBeenLastCalledWith('nord', true);
  });

  it('a font change reaches every session', () => {
    registry.getOrCreate({ id: 'a', cwd: '/w' });
    registry.getOrCreate({ id: 'b', cwd: '/w' });
    registry.setAllTerminalFonts('Menlo');
    expect(fake('a').setTerminalFont).toHaveBeenCalledWith('Menlo');
    expect(fake('b').setTerminalFont).toHaveBeenCalledWith('Menlo');
  });
});

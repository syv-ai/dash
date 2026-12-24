import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { RESTART_WAIT_MS, SessionLifecycle } from '../sessionLifecycle';
import {
  runAttach,
  runReattach,
  runRespawn,
  runRestart,
  type PtyPort,
  type SessionHost,
} from '../sessionRuns';

/*
 * A session's runs against a fake port and host: the order of what they do,
 * and where each await can be overtaken. `calls` holds both sides in order.
 */

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

type Gate = 'kill' | 'start' | 'restart' | 'snapshot' | 'startPty' | 'mount';

function rig(over: Partial<SessionHost> = {}) {
  const calls: string[] = [];
  const gates = new Map<Gate, Deferred<void>>();
  /** Hold the next call through `gate` until `release(gate)`. */
  const hold = (gate: Gate) => gates.set(gate, deferred());
  const release = (gate: Gate) => {
    gates.get(gate)!.resolve();
    gates.delete(gate);
  };
  const pass = async (gate: Gate) => {
    await gates.get(gate)?.promise;
  };
  const port = withChannels({
    'pty:kill': vi.fn(async (id: string) => {
      calls.push(`kill:${id}`);
      await pass('kill');
      return { success: true };
    }),
    'pty:start': vi.fn(async (o: { id: string }) => {
      calls.push(`start:${o.id}`);
      await pass('start');
      return { success: true, data: { reattached: false } };
    }),
    'pty:restartSession': vi.fn(async (id: string) => {
      calls.push(`restartSession:${id}`);
      await pass('restart');
      return { success: true };
    }),
    'pty:getSnapshot': vi.fn(async (id: string) => {
      calls.push(`snapshot:${id}`);
      await pass('snapshot');
      return { success: true, data: null };
    }),
    'pty:listForTask': vi.fn(async () => ({ success: true, data: [] as string[] })),
  });
  let container: HTMLElement | null = null;
  const record =
    (name: string) =>
    (..._args: unknown[]) =>
      void calls.push(name);
  const host: SessionHost = {
    id: 'shell:t1',
    cwd: '/w/repo',
    shellOnly: true,
    mainOwned: false,
    foreign: false,
    get container() {
      return container;
    },
    show: (c) => {
      container = c;
      calls.push('show');
    },
    mount: async () => {
      calls.push('mount');
      await pass('mount');
    },
    reveal: record('reveal'),
    observe: record('observe'),
    bufferStartup: record('bufferStartup'),
    write: (data) => void calls.push(`write:${data}`),
    activity: (kind) => void calls.push(`activity:${kind}`),
    setDetached: (info) =>
      void calls.push(info ? `setDetached:${JSON.stringify(info)}` : 'setDetached(null)'),
    startPty: async () => {
      calls.push('startPty');
      await pass('startPty');
      return { ok: true, isDirectSpawn: true };
    },
    spawnSize: () => ({ cols: 80, rows: 24 }),
    finishAttach: record('finishAttach'),
    beginRestart: record('beginRestart'),
    resetTerminal: record('resetTerminal'),
    connectPtyListeners: record('connect'),
    dropPtyListeners: record('drop'),
    flushBuffered: record('flush'),
    armReadyFallback: record('armReady'),
    clearBuffer: record('clearBuffer'),
    ...over,
  };
  const life = new SessionLifecycle();
  const attach = (c: HTMLElement, opts?: { autoFocus?: boolean }) =>
    runAttach(life, port as unknown as PtyPort, host, c, opts);
  return {
    calls,
    port,
    host,
    life,
    hold,
    release,
    attach,
    restart: () => runRestart(life, port as unknown as PtyPort, host),
    respawn: () => runRespawn(life, host, attach),
    reattach: () => runReattach(life, host, attach),
    hide: () => (container = null),
  };
}

const agent = { id: 't1', shellOnly: false } as const;
const pane = {} as HTMLElement;
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('runRestart', () => {
  it('restart (shell) kills, then starts', async () => {
    const r = rig();
    await r.restart();
    expect(r.calls).toEqual([
      'beginRestart',
      'kill:shell:t1',
      'start:shell:t1',
      'connect',
      'flush',
      'armReady',
    ]);
    expect(r.life.ptyStarted).toBe(true);
  });

  it('a shell restart starts only once its kill has settled', async () => {
    const r = rig();
    r.hold('kill');
    const run = r.restart();
    await settle();
    expect(r.port['pty:start']).not.toHaveBeenCalled();
    r.release('kill');
    await run;
    expect(r.port['pty:start']).toHaveBeenCalledTimes(1);
  });

  it('restart (agent) restarts the session, resets, then starts the PTY', async () => {
    const r = rig(agent);
    await r.restart();
    expect(r.calls).toEqual([
      'beginRestart',
      'restartSession:t1',
      'resetTerminal',
      'setDetached(null)',
      'connect',
      'startPty',
      'flush',
      'armReady',
    ]);
  });

  it('an agent restart listens before its start, so a workspace-trust prompt it runs shows live', async () => {
    let listening = false;
    const r = rig({
      ...agent,
      startPty: async () => {
        listening = r.calls.includes('connect');
        return { ok: true, isDirectSpawn: true };
      },
    });
    await r.restart();
    expect(listening).toBe(true);
  });

  it('a foreign session is killed and attached again, not re-dispatched', async () => {
    const r = rig({ id: 'session:j1', shellOnly: false, foreign: true });
    await r.restart();
    expect(r.calls.slice(0, 3)).toEqual(['beginRestart', 'kill:session:j1', 'resetTerminal']);
  });

  it('is busy from its start', async () => {
    const r = rig();
    const run = r.restart();
    expect(r.life.busy).toBe(true);
    await run;
  });

  it('a restart whose start throws still flushes the buffer and lets the session go', async () => {
    const r = rig({
      ...agent,
      startPty: async () => {
        throw new Error('ipc gone');
      },
    });
    await expect(r.restart()).rejects.toThrow('ipc gone');
    expect(r.calls).toContain('flush');
    expect(r.calls).toContain('armReady');
    expect(r.life.awaitingReady).toBe(false);
    expect(r.life.busy).toBe(false);
  });

  it('a restart whose session restart throws still flushes the buffer', async () => {
    const r = rig(agent);
    r.port['pty:restartSession'].mockRejectedValueOnce(new Error('ipc gone'));
    await expect(r.restart()).rejects.toThrow('ipc gone');
    expect(r.calls).toContain('flush');
    expect(r.life.busy).toBe(false);
  });

  it('a restart main refuses shows the session it had again, and rejects with the reason', async () => {
    const r = rig(agent);
    r.port['pty:restartSession'].mockResolvedValueOnce({
      success: false,
      error: 'no room',
      code: 'UNAVAILABLE',
    } as never);
    await expect(r.restart()).rejects.toThrow('no room');
    expect(r.calls).toContain('startPty');
    expect(r.life.ptyStarted).toBe(true);
    expect(r.life.busy).toBe(false);
  });

  it('a disposed session does not restart', async () => {
    const r = rig();
    r.life.dispose();
    await r.restart();
    expect(r.calls).toEqual([]);
  });
});

describe('runAttach', () => {
  it('attach (shell) shows, mounts, observes, reads the snapshot, starts the shell, then finishes', async () => {
    const r = rig();
    await r.attach(pane);
    expect(r.calls).toEqual([
      'show',
      'mount',
      'reveal',
      'observe',
      'bufferStartup',
      'snapshot:shell:t1',
      'start:shell:t1',
      'finishAttach',
    ]);
    expect(r.life.ptyStarted).toBe(true);
  });

  it('a fresh shell with a snapshot of more than a prompt replays it, then parks the cursor', async () => {
    const r = rig();
    r.port['pty:getSnapshot'].mockResolvedValueOnce({
      success: true,
      data: { data: 'old output\r\n' },
    } as never);
    await r.attach(pane);
    expect(r.calls).toContain('write:old output\r\n');
    expect(r.calls).toContain('write:\r\n');
  });

  it('attach (agent) clears the Detached card, veils, starts the session, then finishes', async () => {
    const r = rig(agent);
    await r.attach(pane);
    expect(r.calls).toEqual([
      'show',
      'mount',
      'reveal',
      'observe',
      'bufferStartup',
      'setDetached(null)',
      'activity:attach',
      'startPty',
      'finishAttach',
    ]);
  });

  it('a started session only shows, mounts, reveals, observes and finishes', async () => {
    const r = rig();
    r.life.setStarted(r.life.begin('restart'), true);
    await r.attach(pane);
    expect(r.calls).toEqual(['show', 'mount', 'reveal', 'observe', 'finishAttach']);
  });

  it('only the current attach reveals the pane: one overtaken during its mount does not', async () => {
    const r = rig();
    r.hold('mount');
    const first = r.attach({} as HTMLElement);
    await settle();
    const second = r.attach(pane);
    r.release('mount');
    await Promise.all([first, second]);
    expect(r.calls.filter((c) => c === 'reveal')).toHaveLength(1);
    expect(r.host.container).toBe(pane);
  });

  it('a detach during the mount leaves the pane hidden', async () => {
    const r = rig();
    r.hold('mount');
    const run = r.attach(pane);
    await settle();
    r.life.detach();
    r.release('mount');
    await run;
    expect(r.calls).not.toContain('reveal');
    expect(r.calls).not.toContain('observe');
  });

  it('a later attach makes the earlier one stop at its next await', async () => {
    const r = rig();
    r.hold('snapshot');
    const first = r.attach(pane);
    await settle();
    const second = r.attach(pane);
    r.release('snapshot');
    await Promise.all([first, second]);
    // The first never starts: only the second's start and finish happen.
    expect(r.calls.filter((c) => c.startsWith('start:'))).toHaveLength(1);
    expect(r.calls.filter((c) => c === 'finishAttach')).toHaveLength(1);
  });

  it('a service tab whose PTY is gone says so, counts as started and finishes nothing', async () => {
    const r = rig({ id: 'service:t1:web', mainOwned: true });
    await r.attach(pane);
    expect(r.calls.at(-1)).toContain('Backing process not running');
    expect(r.port['pty:listForTask']).toHaveBeenCalledWith('t1', { kinds: ['service'] });
    expect(r.life.ptyStarted).toBe(true);
  });

  it('a disposed session does not attach', async () => {
    const r = rig();
    r.life.dispose();
    await r.attach(pane);
    expect(r.calls).toEqual([]);
  });
});

describe('runRespawn and runReattach', () => {
  it('respawn re-attaches when mounted', async () => {
    const r = rig();
    await r.attach(pane);
    r.calls.length = 0;
    await r.respawn();
    expect(r.calls.slice(0, 4)).toEqual(['drop', 'clearBuffer', 'resetTerminal', 'show']);
    expect(r.calls).toContain('start:shell:t1');
  });

  it('respawn without a pane only resets, for the next attach', async () => {
    const r = rig();
    await r.respawn();
    expect(r.calls).toEqual(['drop', 'clearBuffer', 'resetTerminal']);
    expect(r.life.ptyStarted).toBe(false);
  });

  it('reattach attaches only a shown session whose PTY is not started', async () => {
    const r = rig(agent);
    await r.reattach();
    expect(r.calls).toEqual([]);
    await r.attach(pane);
    r.calls.length = 0;
    await r.reattach();
    expect(r.calls).toEqual([]);
    r.life.stopped();
    await r.reattach();
    expect(r.calls[0]).toBe('clearBuffer');
    expect(r.calls).toContain('startPty');
  });
});

/** The pane let go of the session, as TerminalSessionManager.detach does. */
const detach = (r: ReturnType<typeof rig>) => {
  r.life.detach();
  r.hide();
};

describe('races: start, attach, restart', () => {
  it('dispose during restart: no pty:start after the kill resolves', async () => {
    const r = rig();
    r.hold('kill');
    const run = r.restart();
    await settle();
    r.life.dispose();
    r.release('kill');
    await run;
    expect(r.port['pty:start']).not.toHaveBeenCalled();
    expect(r.calls).not.toContain('connect');
    expect(r.calls).not.toContain('armReady');
  });

  it('dispose during an agent restart: no attach client after the session restarts', async () => {
    const r = rig(agent);
    r.hold('restart');
    const run = r.restart();
    await settle();
    r.life.dispose();
    r.release('restart');
    await run;
    expect(r.calls).not.toContain('startPty');
  });

  it('two overlapping restarts start the PTY once', async () => {
    const r = rig();
    r.hold('kill');
    const a = r.restart();
    const b = r.restart();
    r.release('kill');
    await Promise.all([a, b]);
    expect(r.port['pty:kill']).toHaveBeenCalledTimes(1);
    expect(r.port['pty:start']).toHaveBeenCalledTimes(1);
  });

  it('a restart after the first one settled runs again', async () => {
    const r = rig();
    await r.restart();
    await r.restart();
    expect(r.port['pty:start']).toHaveBeenCalledTimes(2);
  });

  it('dispose during attach: the late start is killed, nothing is written', async () => {
    const r = rig();
    r.hold('start');
    r.hold('kill');
    const run = r.attach(pane);
    await settle();
    r.life.dispose();
    r.release('start');
    await run;
    // The run ended with its kill still held: a superseded run doesn't wait.
    expect(r.port['pty:kill']).toHaveBeenCalledWith('shell:t1');
    expect(r.port['pty:kill']).toHaveBeenCalledTimes(1);
    expect(r.calls.filter((c) => c.startsWith('write:') || c === 'finishAttach')).toEqual([]);
  });

  it('detach during attach creates no observer', async () => {
    const r = rig();
    r.hold('mount');
    const run = r.attach(pane);
    await settle();
    detach(r);
    r.release('mount');
    await run;
    expect(r.calls).not.toContain('observe');
  });

  it('detach during attach leaves the PTY for the next attach to adopt', async () => {
    const r = rig();
    r.hold('start');
    const run = r.attach(pane);
    await settle();
    detach(r);
    r.release('start');
    await run;
    expect(r.life.ptyStarted).toBe(false);
    expect(r.port['pty:kill']).not.toHaveBeenCalled();
    expect(r.calls).not.toContain('finishAttach');
  });

  it('detach during restart keeps the session held', async () => {
    const r = rig();
    r.hold('kill');
    const run = r.restart();
    await settle();
    detach(r);
    expect(r.life.busy).toBe(true);
    r.release('kill');
    await run;
  });

  it("restart during attach: the attach's late response is ignored", async () => {
    const r = rig();
    r.hold('snapshot');
    const attach = r.attach(pane);
    await settle();
    await r.restart();
    r.release('snapshot');
    await attach;
    // One start, the restart's; the attach still finishes the pane, once.
    expect(r.port['pty:start']).toHaveBeenCalledTimes(1);
    expect(r.calls.filter((c) => c === 'finishAttach')).toHaveLength(1);
    expect(r.calls.at(-1)).toBe('finishAttach');
  });

  it('a restart overtaking the attach’s own start: its result is dropped, the pane finished after the restart', async () => {
    const r = rig();
    r.hold('start');
    const attach = r.attach(pane);
    await settle();
    const restart = r.restart();
    r.release('start');
    await Promise.all([attach, restart]);
    expect(r.calls.filter((c) => c === 'finishAttach')).toHaveLength(1);
    expect(r.calls.indexOf('finishAttach')).toBeGreaterThan(r.calls.indexOf('armReady'));
    expect(r.life.ptyStarted).toBe(true);
  });

  it('a restart landing during mount: the pane is observed and finished once, the PTY started once', async () => {
    const r = rig();
    r.hold('mount');
    const attach = r.attach(pane);
    await settle();
    const restart = r.restart();
    r.release('mount');
    await Promise.all([attach, restart]);
    expect(r.calls).toContain('observe');
    expect(r.calls.filter((c) => c === 'finishAttach')).toHaveLength(1);
    expect(r.port['pty:start']).toHaveBeenCalledTimes(1);
    expect(r.calls).not.toContain('bufferStartup');
  });

  it('an attach waits for a restart in flight only up to main’s restart deadline', async () => {
    const r = rig();
    r.hold('kill');
    void r.restart();
    const attach = r.attach(pane);
    await vi.advanceTimersByTimeAsync(RESTART_WAIT_MS - 1);
    expect(r.calls).not.toContain('finishAttach');
    await vi.advanceTimersByTimeAsync(1);
    await attach;
    expect(r.calls.at(-1)).toBe('finishAttach');
  });

  it('restart during mount whose start is cancelled: one startPty, Detached card kept, finish once', async () => {
    const startPty = vi.fn(async () => ({ ok: false, isDirectSpawn: false, cancelled: true }));
    const r = rig({ ...agent, startPty });
    r.hold('mount');
    const attach = r.attach(pane);
    await settle();
    const restart = r.restart();
    r.release('mount');
    await Promise.all([attach, restart]);
    expect(startPty).toHaveBeenCalledTimes(1);
    expect(r.life.ptyStarted).toBe(false);
    const cardAt = r.calls.findIndex((c) => c.startsWith('setDetached:'));
    expect(cardAt).toBeGreaterThan(-1);
    expect(r.calls.slice(cardAt)).not.toContain('setDetached(null)');
    expect(r.calls.filter((c) => c === 'finishAttach')).toHaveLength(1);
  });

  it('restart during mount that outlasts the wait: the attach finishes the pane and starts nothing', async () => {
    const startPty = vi.fn(async () => ({ ok: true, isDirectSpawn: true }));
    const r = rig({ ...agent, startPty });
    r.hold('mount');
    r.hold('restart');
    const attach = r.attach(pane);
    await settle();
    void r.restart();
    r.release('mount');
    await vi.advanceTimersByTimeAsync(RESTART_WAIT_MS);
    await attach;
    expect(startPty).not.toHaveBeenCalled();
    expect(r.calls).not.toContain('bufferStartup');
    expect(r.calls.filter((c) => c === 'finishAttach')).toHaveLength(1);
  });

  it('a start main cancelled while the pane shows: not started, and the pane offers a fresh start', async () => {
    const r = rig({
      ...agent,
      startPty: async () => ({ ok: false, isDirectSpawn: false, cancelled: true }),
    });
    await r.attach(pane);
    expect(r.life.ptyStarted).toBe(false);
    expect(r.calls).toContain('setDetached:{"reason":"cancelled"}');
  });

  it('a start main cancelled after the pane went: not started, and nothing shown', async () => {
    const r = rig({
      ...agent,
      startPty: async () => ({ ok: false, isDirectSpawn: false, cancelled: true }),
    });
    await r.restart();
    expect(r.life.ptyStarted).toBe(false);
    expect(r.calls.filter((c) => c.startsWith('setDetached:'))).toEqual([]);
  });

  // Passes today: a respawn re-attaches, and an attach supersedes an attach.
  it("respawn during attach: the attach's late response is ignored", async () => {
    const r = rig();
    r.hold('snapshot');
    const first = r.attach(pane);
    await settle();
    const respawn = r.respawn();
    r.release('snapshot');
    await Promise.all([first, respawn]);
    expect(r.port['pty:start']).toHaveBeenCalledTimes(1);
    expect(r.calls.filter((c) => c === 'finishAttach')).toHaveLength(1);
  });

  it('an attach during a restart waits for it and starts nothing of its own', async () => {
    const r = rig();
    r.hold('kill');
    const restart = r.restart();
    const attach = r.attach(pane);
    await settle();
    r.release('kill');
    await Promise.all([restart, attach]);
    expect(r.port['pty:start']).toHaveBeenCalledTimes(1);
    expect(r.calls.at(-1)).toBe('finishAttach');
    expect(r.calls).not.toContain('bufferStartup');
  });

  it('a session mid-attach is shown before its first await, so eviction holds it', async () => {
    const r = rig();
    r.hold('mount');
    const run = r.attach(pane);
    expect(r.calls).toEqual(['show', 'mount']);
    expect(r.host.container).toBe(pane);
    r.release('mount');
    await run;
  });
});

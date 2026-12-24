import * as path from 'path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ServiceRunner } from '../ServiceRunner';
import type { TaskPort } from '@shared/ports';

function port(over: Partial<TaskPort>): TaskPort {
  return {
    id: 'id1',
    taskId: 't1',
    label: 'Web',
    envVar: 'WEB_PORT',
    defaultPort: 3000,
    hostPort: 3100,
    source: 'hash',
    runCommand: null,
    stopCommand: null,
    logsCommand: null,
    cwd: null,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

let deps: {
  getTaskPath: ReturnType<typeof vi.fn>;
  getPorts: ReturnType<typeof vi.fn>;
  portEnv: ReturnType<typeof vi.fn>;
  clearSnapshot: ReturnType<typeof vi.fn>;
  drawerTabsAdd: ReturnType<typeof vi.fn>;
  drawerTabsCloseIfExists: ReturnType<typeof vi.fn>;
  startPty: ReturnType<typeof vi.fn>;
  killPty: ReturnType<typeof vi.fn>;
  ptyAlive: ReturnType<typeof vi.fn>;
  exec: ReturnType<typeof vi.fn>;
  commandShell: ReturnType<typeof vi.fn>;
  listeningPids: ReturnType<typeof vi.fn>;
  processName: ReturnType<typeof vi.fn>;
  killPid: ReturnType<typeof vi.fn>;
  liveness: ReturnType<typeof vi.fn>;
  notifyChanged: ReturnType<typeof vi.fn>;
  toast: ReturnType<typeof vi.fn>;
  focusTab: ReturnType<typeof vi.fn>;
  sleep: ReturnType<typeof vi.fn>;
  ptyText: ReturnType<typeof vi.fn>;
};
let runner: ServiceRunner;

beforeEach(() => {
  deps = {
    getTaskPath: vi.fn(() => '/wt'),
    getPorts: vi.fn(() => [] as TaskPort[]),
    portEnv: vi.fn(() => ({ SERVER_PORT: '11280' })),
    clearSnapshot: vi.fn(),
    drawerTabsAdd: vi.fn((_tid: string, o: { id: string }) => ({ id: o.id })),
    drawerTabsCloseIfExists: vi.fn(),
    startPty: vi.fn(async () => ({})),
    killPty: vi.fn(),
    ptyAlive: vi.fn(() => true),
    exec: vi.fn(async () => ({ code: 0, stderrTail: '' })),
    commandShell: vi.fn((cmd: string) => ({
      file: '/bin/zsh',
      ptyArgs: ['-lc', cmd],
    })),
    listeningPids: vi.fn(async () => [] as number[]),
    processName: vi.fn(async () => 'node'),
    killPid: vi.fn(async () => null),
    liveness: vi.fn(() => 'down' as const),
    notifyChanged: vi.fn(),
    toast: vi.fn(),
    focusTab: vi.fn(),
    sleep: vi.fn(async () => {}),
    ptyText: vi.fn(async () => 'server log'),
  };
  runner = new ServiceRunner(deps as never);
});

describe('start', () => {
  it('spawns the run command in a service tab with merged cwd', async () => {
    const p = port({ runCommand: 'pnpm dev', cwd: 'apps/web' });
    deps.getPorts.mockReturnValue([p]); // status() enumerates the ports list
    await runner.start('t1', p);
    expect(deps.drawerTabsAdd).toHaveBeenCalledWith('t1', {
      kind: 'service',
      label: 'Web',
      featureId: 'ports',
      id: 'service:t1:web',
    });
    expect(deps.commandShell).toHaveBeenCalledWith('pnpm dev');
    const opts = deps.startPty.mock.calls[0]![0] as Record<string, unknown>;
    expect(opts.command).toBe('/bin/zsh');
    expect(opts.args).toEqual(['-lc', 'pnpm dev']);
    expect(opts.cwd).toBe(path.join('/wt', 'apps/web'));
    expect(runner.status('t1').Web!.ownedTabId).toBe('service:t1:web');
    expect(deps.notifyChanged).toHaveBeenCalledWith('t1');
  });

  it("hands the PTY a shell's raw Windows command line as it is", async () => {
    deps.commandShell.mockReturnValue({
      file: 'C:\\Windows\\system32\\cmd.exe',
      ptyArgs: '/d /s /c "pnpm dev && echo up"',
    });
    await runner.start('t1', port({ runCommand: 'pnpm dev && echo up' }));
    const opts = deps.startPty.mock.calls[0]![0] as Record<string, unknown>;
    expect(opts.command).toBe('C:\\Windows\\system32\\cmd.exe');
    expect(opts.args).toBe('/d /s /c "pnpm dev && echo up"');
  });

  it('spawns with the allocated port env (the whole point of the wiring)', async () => {
    await runner.start('t1', port({ runCommand: 'npm run server' }));
    expect(deps.portEnv).toHaveBeenCalledWith('t1');
    const opts = deps.startPty.mock.calls[0]![0] as Record<string, unknown>;
    expect(opts.env).toEqual({ SERVER_PORT: '11280' });
  });

  it('clears the stale tab snapshot before spawning a fresh run', async () => {
    await runner.start('t1', port({ runCommand: 'npm run server' }));
    expect(deps.clearSnapshot).toHaveBeenCalledWith('service:t1:web');
    const snapOrder = deps.clearSnapshot.mock.invocationCallOrder[0]!;
    const spawnOrder = deps.startPty.mock.invocationCallOrder[0]!;
    expect(snapOrder).toBeLessThan(spawnOrder);
  });

  it('re-running an owned service kills the old PTY first', async () => {
    await runner.start('t1', port({ runCommand: 'pnpm dev' }));
    await runner.start('t1', port({ runCommand: 'pnpm dev' }));
    expect(deps.killPty).toHaveBeenCalledWith('service:t1:web');
    expect(deps.startPty).toHaveBeenCalledTimes(2);
  });

  it('focuses the tab with reset:true so the renderer re-links to the new PTY', async () => {
    // The PTY is respawned under the same id; without reset the renderer keeps
    // a stale session bound to the dead process and the tab renders blank.
    await runner.start('t1', port({ runCommand: 'pnpm dev' }));
    expect(deps.focusTab).toHaveBeenCalledWith('t1', 'service:t1:web', { reset: true });
  });

  it('no run command -> error result and toast, no spawn', async () => {
    const r = await runner.start('t1', port({}));
    expect(r).toEqual({ ok: false, message: 'Web has no run command' });
    expect(deps.startPty).not.toHaveBeenCalled();
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'error',
        title: "Couldn't start Web",
        description: 'Web has no run command',
        key: 'service:Web',
      }),
    );
  });

  it('a task gone from under a stop or logs says so in a toast', async () => {
    deps.getTaskPath.mockReturnValue(undefined);
    await runner.stop('t1', port({ stopCommand: 'make down' }));
    await runner.logs('t1', port({ logsCommand: 'tail -f log' }));
    expect(deps.toast.mock.calls.map(([t]) => t.title)).toEqual([
      "Couldn't stop Web",
      "Couldn't open logs for Web",
    ]);
  });
});

describe('stop chain', () => {
  it('owned + alive -> kills the PTY, no exec, no PID kill', async () => {
    await runner.start('t1', port({ runCommand: 'pnpm dev' }));
    await runner.stop('t1', port({ runCommand: 'pnpm dev' }));
    expect(deps.killPty).toHaveBeenCalledWith('service:t1:web');
    expect(deps.exec).not.toHaveBeenCalled();
    expect(deps.listeningPids).not.toHaveBeenCalled();
  });

  it('not owned + stop command -> exec; failure does NOT fall through to PID kill', async () => {
    deps.exec.mockResolvedValueOnce({ code: 1, stderrTail: 'boom' });
    const r = await runner.stop('t1', port({ stopCommand: 'docker compose stop web' }));
    expect(deps.exec).toHaveBeenCalledWith('docker compose stop web', '/wt');
    expect(r.ok).toBe(false);
    expect(deps.listeningPids).not.toHaveBeenCalled();
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', key: 'service:Web', description: 'boom' }),
    );
  });

  it("toasts the line of a failed stop command's output that says why, and answers all of it", async () => {
    const stderrTail =
      ' Container web  Stopping\nError response from daemon: no such container\nexit 1';
    deps.exec.mockResolvedValueOnce({ code: 1, stderrTail });
    const r = await runner.stop('t1', port({ stopCommand: 'docker compose stop web' }));
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({
        description: 'Error response from daemon: no such container',
        whole: stderrTail,
      }),
    );
    expect(r.message).toContain(stderrTail);
  });

  it('not owned, no stop command -> kills the PIDs listening on the port', async () => {
    deps.listeningPids.mockResolvedValueOnce([4242]);
    const r = await runner.stop('t1', port({}));
    expect(deps.listeningPids).toHaveBeenCalledWith(3100);
    expect(deps.killPid).toHaveBeenCalledWith(4242);
    expect(r.ok).toBe(true);
    expect(deps.toast).toHaveBeenCalledWith(expect.objectContaining({ kind: 'info' }));
  });

  it("leaves Docker's port proxy alone and asks for a stop command", async () => {
    deps.listeningPids.mockResolvedValueOnce([900]);
    deps.processName.mockResolvedValueOnce('com.docker.backend');
    const r = await runner.stop('t1', port({}));
    expect(deps.killPid).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/com\.docker\.backend.*stop command for Web/s);
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', key: 'service:Web' }),
    );
  });

  it.each([
    [4, 'System'],
    [700, 'wslrelay.exe'],
    [701, 'vpnkit.exe'],
    [702, 'docker-proxy'],
    [703, 'gvproxy'],
    [704, 'rootlessport'],
    [705, 'rootlesskit'],
    [706, 'limactl'],
    [707, 'OrbStack Helper'],
  ])('never kills port proxy PID %i (%s)', async (pid, name) => {
    deps.listeningPids.mockResolvedValueOnce([pid]);
    deps.processName.mockResolvedValueOnce(name);
    expect((await runner.stop('t1', port({}))).ok).toBe(false);
    expect(deps.killPid).not.toHaveBeenCalled();
  });

  it('kills the service beside a proxy on the same port, not the proxy', async () => {
    deps.listeningPids.mockResolvedValueOnce([900, 4242]);
    deps.processName.mockResolvedValueOnce('com.docker.backend').mockResolvedValueOnce('node');
    expect((await runner.stop('t1', port({}))).ok).toBe(true);
    expect(deps.killPid.mock.calls).toEqual([[4242]]);
  });

  it('reports a failed kill instead of claiming it stopped', async () => {
    deps.listeningPids.mockResolvedValueOnce([4242]);
    deps.killPid.mockResolvedValueOnce("taskkill couldn't end PID 4242");
    const r = await runner.stop('t1', port({}));
    expect(r).toEqual({ ok: false, message: "Couldn't stop Web: taskkill couldn't end PID 4242" });
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', description: "taskkill couldn't end PID 4242" }),
    );
  });

  it('no PIDs found -> error toast keyed by the service, ok:false', async () => {
    const r = await runner.stop('t1', port({}));
    expect(r.ok).toBe(false);
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', key: 'service:Web' }),
    );
  });

  it('owned but PTY dead -> falls through to stop command', async () => {
    await runner.start('t1', port({ runCommand: 'x', stopCommand: 'y' }));
    deps.ptyAlive.mockReturnValue(false);
    await runner.stop('t1', port({ runCommand: 'x', stopCommand: 'y' }));
    expect(deps.exec).toHaveBeenCalledWith('y', '/wt');
  });
});

describe('logs', () => {
  it('owned + alive -> focuses the run tab', async () => {
    await runner.start('t1', port({ runCommand: 'pnpm dev' }));
    await runner.logs('t1', port({ runCommand: 'pnpm dev' }));
    expect(deps.focusTab).toHaveBeenCalledWith('t1', 'service:t1:web');
    expect(deps.startPty).toHaveBeenCalledTimes(1); // no extra spawn
  });

  it('not owned + logs command -> spawns a :logs tab (not recorded as ownership)', async () => {
    deps.ptyAlive.mockReturnValue(false);
    await runner.logs('t1', port({ logsCommand: 'docker compose logs -f web' }));
    expect(deps.drawerTabsAdd).toHaveBeenCalledWith('t1', {
      kind: 'service',
      label: 'Web logs',
      featureId: 'ports',
      id: 'service:t1:web:logs',
    });
    expect(runner.status('t1').Web?.ownedTabId ?? null).toBe(null);
    // Logs commands may reference ports too, and a reused logs tab id must
    // not replay the previous tail.
    const opts = deps.startPty.mock.calls[0]![0] as Record<string, unknown>;
    expect(opts.env).toEqual({ SERVER_PORT: '11280' });
    expect(deps.clearSnapshot).toHaveBeenCalledWith('service:t1:web:logs');
  });
});

describe('startAll', () => {
  it('starts every runnable, non-up service with a stagger; continues past failures', async () => {
    deps.getPorts.mockReturnValue([
      port({ label: 'A', hostPort: 1, runCommand: 'a' }),
      port({ label: 'B', hostPort: 2, runCommand: 'b' }),
      port({ label: 'C', hostPort: 3 }), // no run command
      port({ label: 'D', hostPort: 4, runCommand: 'd' }),
    ]);
    deps.liveness.mockImplementation((_tid: string, p: number) => (p === 2 ? 'up' : 'down'));
    deps.startPty.mockRejectedValueOnce(new Error('spawn fail')); // A fails
    await runner.startAll('t1');
    // A attempted (failed), B skipped (up), C skipped (no run), D started.
    expect(deps.startPty.mock.calls.map(([opts]) => (opts as { id: string }).id)).toEqual([
      'service:t1:a',
      'service:t1:d',
    ]);
    expect(deps.sleep).toHaveBeenCalled(); // stagger between starts
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', key: 'service:A', description: 'spawn fail' }),
    );
    expect(deps.toast).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'error', title: 'Run all: failed to start A' }),
    );
  });
});

describe('stopAll', () => {
  it('stops only running services (Dash-owned or listening), skips idle ones', async () => {
    const a = port({ label: 'A', hostPort: 1, runCommand: 'a' });
    const b = port({ label: 'B', hostPort: 2, stopCommand: 'stop-b' });
    const c = port({ label: 'C', hostPort: 3, stopCommand: 'stop-c' });
    deps.getPorts.mockReturnValue([a, b, c]);
    // A is Dash-owned (started below); B is listening (liveness up); C is idle.
    deps.liveness.mockImplementation((_tid: string, p: number) => (p === 2 ? 'up' : 'down'));
    await runner.start('t1', a);
    deps.killPty.mockClear();
    deps.exec.mockResolvedValue({ code: 0, stderrTail: '' });

    await runner.stopAll('t1');

    expect(deps.killPty).toHaveBeenCalledWith('service:t1:a'); // owned -> PTY kill
    expect(deps.exec).toHaveBeenCalledWith('stop-b', '/wt'); // listening -> stop command
    expect(deps.exec).not.toHaveBeenCalledWith('stop-c', '/wt'); // idle -> skipped
    expect(deps.toast).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.stringContaining('Stop all') }),
    );
  });
});

describe('service self-exit', () => {
  it('a service dying on its own drops ownership and notifies the panel', async () => {
    const p = port({ runCommand: 'pnpm dev' });
    deps.getPorts.mockReturnValue([p]);
    await runner.start('t1', p);
    deps.notifyChanged.mockClear();

    const opts = deps.startPty.mock.calls[0]![0] as { onExit?: () => void };
    expect(typeof opts.onExit).toBe('function');
    opts.onExit!();

    expect(runner.status('t1').Web!.ownedTabId).toBe(null);
    expect(deps.notifyChanged).toHaveBeenCalledWith('t1');
  });

  it('logs tabs do not register an exit hook (their death is not a status change)', async () => {
    deps.ptyAlive.mockReturnValue(false);
    await runner.logs('t1', port({ logsCommand: 'docker compose logs -f web' }));
    const opts = deps.startPty.mock.calls[0]![0] as { onExit?: () => void };
    expect(opts.onExit).toBeUndefined();
  });
});

describe('releaseTab', () => {
  it('drops ownership for a closed run tab and notifies the panel', async () => {
    const p = port({ runCommand: 'pnpm dev' });
    deps.getPorts.mockReturnValue([p]);
    await runner.start('t1', p);
    expect(runner.status('t1').Web!.ownedTabId).toBe('service:t1:web');
    deps.notifyChanged.mockClear();

    runner.releaseTab('t1', 'service:t1:web');

    expect(runner.status('t1').Web!.ownedTabId).toBe(null);
    expect(deps.notifyChanged).toHaveBeenCalledWith('t1');
  });
});

describe('status', () => {
  it('drops ownership when the PTY died', async () => {
    const p = port({ runCommand: 'pnpm dev' });
    deps.getPorts.mockReturnValue([p]);
    await runner.start('t1', p);
    deps.ptyAlive.mockReturnValue(false);
    expect(runner.status('t1').Web!.ownedTabId).toBe(null);
  });
});

describe('findPort / output', () => {
  it('finds a port by label', () => {
    const p = port({ label: 'API' });
    deps.getPorts.mockReturnValue([port({}), p]);
    expect(runner.findPort('t1', 'API')).toBe(p);
    expect(runner.findPort('t1', 'nope')).toBeUndefined();
  });

  it("reads the owned run PTY's text", async () => {
    const p = port({ runCommand: 'pnpm dev' });
    deps.getPorts.mockReturnValue([p]);
    await runner.start('t1', p);
    expect(await runner.output('t1', 'Web', 40)).toBe('server log');
    expect(deps.ptyText).toHaveBeenCalledWith('service:t1:web', 40);
  });

  it('is null when Dash does not own a live run PTY for the service', async () => {
    expect(await runner.output('t1', 'Web', 40)).toBeNull();
    const p = port({ runCommand: 'pnpm dev' });
    await runner.start('t1', p);
    deps.ptyAlive.mockReturnValue(false);
    expect(await runner.output('t1', 'Web', 40)).toBeNull();
    expect(deps.ptyText).not.toHaveBeenCalled();
  });
});

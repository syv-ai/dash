import { describe, it, expect, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { PtyRegistry, type PtyKind } from '../PtyRegistry';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');

function fakeProc() {
  const exits = new Set<(e: { exitCode: number }) => void>();
  const proc = {
    kill: vi.fn((_signal?: string) => [...exits].forEach((cb) => cb({ exitCode: 0 }))),
    write: vi.fn(),
    resize: vi.fn(),
    onData: () => ({ dispose() {} }),
    onExit: (cb: (e: { exitCode: number }) => void) => {
      exits.add(cb);
      return { dispose: () => exits.delete(cb) };
    },
  };
  return proc;
}

function registry() {
  const procs = new Map<string, ReturnType<typeof fakeProc>>();
  let next = '';
  const ptys = new PtyRegistry({
    loadPty: () =>
      ({
        spawn: () => {
          const proc = fakeProc();
          procs.set(next, proc);
          return proc;
        },
      }) as never,
  });
  const spawn = (
    id: string,
    kind: PtyKind,
    rest: { taskId?: string; featureId?: string; owner?: object } = {},
  ) => {
    next = id;
    ptys.spawn({
      id,
      kind,
      file: '/bin/true',
      args: [],
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      env: {},
      owner: (rest.owner ?? null) as never,
      taskId: rest.taskId,
      featureId: rest.featureId,
    });
  };
  return { ptys, procs, spawn };
}

describe('listForTask', () => {
  it('returns all PTYs for a task when no filter is given', () => {
    const { ptys, spawn } = registry();
    spawn('t1', 'agent', { taskId: 't1' });
    spawn('shell:t1', 'shell', { taskId: 't1' });
    spawn('service:t1:web', 'service', { taskId: 't1', featureId: 'ports' });
    expect(ptys.listForTask('t1').sort()).toEqual(['service:t1:web', 'shell:t1', 't1']);
  });

  it('filters by kinds', () => {
    const { ptys, spawn } = registry();
    spawn('t1', 'agent', { taskId: 't1' });
    spawn('shell:t1', 'shell', { taskId: 't1' });
    spawn('service:t1:web', 'service', { taskId: 't1', featureId: 'ports' });
    expect(ptys.listForTask('t1', { kinds: ['agent', 'shell'] }).sort()).toEqual([
      'shell:t1',
      't1',
    ]);
    expect(ptys.listForTask('t1', { kinds: ['service'] })).toEqual(['service:t1:web']);
  });

  it('filters by featureId', () => {
    const { ptys, spawn } = registry();
    spawn('service:t1:web', 'service', { taskId: 't1', featureId: 'ports' });
    spawn('service:t1:api', 'service', { taskId: 't1', featureId: 'other' });
    expect(ptys.listForTask('t1', { featureId: 'ports' })).toEqual(['service:t1:web']);
  });

  it('does not return PTYs for other tasks', () => {
    const { ptys, spawn } = registry();
    spawn('t1', 'agent', { taskId: 't1' });
    spawn('t2', 'agent', { taskId: 't2' });
    expect(ptys.listForTask('t1')).toEqual(['t1']);
  });
});

describe("a kind's rules", () => {
  pinPlatform('linux');

  it('a page reload ends what no later page re-adopts: attach clients and generators', () => {
    const { ptys, spawn } = registry();
    const page = { send: vi.fn(), isDestroyed: () => false };
    for (const kind of ['agent', 'shell', 'service', 'scaffold'] as const) {
      spawn(kind, kind, { owner: page });
    }
    ptys.releasePage(page as never);
    expect(['agent', 'shell', 'service', 'scaffold'].filter((id) => ptys.has(id))).toEqual([
      'shell',
      'service',
    ]);
    expect(page.send).not.toHaveBeenCalled();
  });

  it('a shell takes the hangup, the rest SIGTERM', () => {
    const { ptys, procs, spawn } = registry();
    for (const kind of ['agent', 'shell', 'service', 'scaffold'] as const) spawn(kind, kind);
    void ptys.killAll();
    expect(
      Object.fromEntries([...procs].map(([id, p]) => [id, p.kill.mock.calls[0]?.[0]])),
    ).toEqual({ agent: 'SIGTERM', shell: 'SIGHUP', service: 'SIGTERM', scaffold: 'SIGTERM' });
  });

  it('counts the live PTYs of each kind', () => {
    const { ptys, spawn } = registry();
    spawn('a', 'agent');
    spawn('b', 'shell');
    spawn('c', 'shell');
    expect(ptys.counts()).toEqual({
      agent: 1,
      bridge: 0,
      shell: 2,
      service: 0,
      scaffold: 0,
      signIn: 0,
    });
  });
});

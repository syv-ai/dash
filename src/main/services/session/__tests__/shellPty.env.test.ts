import { describe, it, expect, beforeEach, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import * as os from 'os';
import * as path from 'path';
import { getWorktreePortEnv } from '@main/services/ports';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');
// No database: each test says the task's port env.
vi.mock('@main/services/ports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@main/services/ports')>()),
  getWorktreePortEnv: vi.fn(),
}));
vi.mock('../ptyShellConfig', () => ({
  ensureShellConfig: () => '/dash/zdotdir',
  shellHistoryPath: (taskId: string) => path.join(os.tmpdir(), `dash-history-${taskId}`),
}));

type FakeProc = {
  options: { env: Record<string, string> };
  onExit(cb: unknown): { dispose(): void };
  emit(data: string): void;
};
const spawned = vi.hoisted(() => [] as FakeProc[]);
// node-pty, faked: the registry's own spawn and output run as in the app.
vi.mock('../PtyRegistry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../PtyRegistry')>();
  const spawn = (_file: string, _args: unknown, options: FakeProc['options']) => {
    const data = new Set<(d: string) => void>();
    const proc = {
      options,
      onData: (cb: (d: string) => void) => (data.add(cb), { dispose: () => data.delete(cb) }),
      onExit: () => ({ dispose() {} }),
      emit: (d: string) => data.forEach((cb) => cb(d)),
    };
    spawned.push(proc);
    return proc;
  };
  return {
    ...actual,
    ptyRegistry: new actual.PtyRegistry({ loadPty: () => ({ spawn }) as never }),
  };
});

import { ptyRegistry } from '../PtyRegistry';
import { startCommandPty, startPty } from '../shellPty';

function fakeOwner() {
  return { send: vi.fn(), isDestroyed: () => false };
}
type Owner = ReturnType<typeof fakeOwner>;
const sent = (owner: Owner, channel: string) =>
  owner.send.mock.calls.filter(([c]) => c === channel).map(([, payload]) => payload);

beforeEach(() => {
  void ptyRegistry.killAll();
  spawned.length = 0;
  vi.mocked(getWorktreePortEnv).mockReturnValue({});
});

describe('a shell', () => {
  pinPlatform('linux');

  it("spawns with no host terminal's identity or Electron's flags, and with Dash's own env", async () => {
    vi.stubEnv('SHELL', '/bin/zsh');
    vi.stubEnv('WARP_SESSION_ID', 'w1');
    vi.stubEnv('TERM_SESSION_ID', 'term-1');
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
    vi.mocked(getWorktreePortEnv).mockReturnValue({ WEB_PORT: '3001' });
    await startPty({ id: 'shell:t1', cwd: '/wt/t1', cols: 80, rows: 24 });
    const { env } = spawned[0]!.options;
    expect(env.WARP_SESSION_ID).toBeUndefined();
    expect(env.TERM_SESSION_ID).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.ZDOTDIR).toBe('/dash/zdotdir');
    expect(env.DASH_HISTFILE).toBe(path.join(os.tmpdir(), 'dash-history-t1'));
    expect(env.WEB_PORT).toBe('3001');
    vi.unstubAllEnvs();
  });

  it('a reattach sends output still batched to the old owner, then belongs to the new one', async () => {
    vi.useRealTimers(); // the mirror serializes on a real timer
    const batched = () => new Promise((r) => setTimeout(r, 20));
    const before = fakeOwner();
    const after = fakeOwner();
    await startPty({ id: 'shell:t1', cwd: '/tmp', cols: 80, rows: 24, sender: before as never });
    spawned[0]!.emit('early\r\n');
    const adopted = await startPty({
      id: 'shell:t1',
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      sender: after as never,
    });
    expect(adopted).toMatchObject({ reattached: true });
    expect(adopted.serializedState).toContain('early');
    expect(sent(before, 'pty:data:shell:t1')).toEqual(['early\r\n']);
    spawned[0]!.emit('late\r\n');
    await batched();
    expect(sent(after, 'pty:data:shell:t1')).toEqual(['late\r\n']);
    expect(sent(before, 'pty:data:shell:t1')).toEqual(['early\r\n']);
  });
});

describe('a project generator', () => {
  it("runs with no host terminal's identity, and ends with its page", async () => {
    vi.stubEnv('WARP_SESSION_ID', 'w1');
    vi.stubEnv('ELECTRON_RUN_AS_NODE', '1');
    const page = fakeOwner();
    await startCommandPty({
      id: 'scaffold:s1',
      kind: 'scaffold',
      command: 'cookiecutter',
      args: ['gh:o/tpl'],
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      owner: page as never,
    });
    const { env } = spawned[0]!.options;
    expect(env.WARP_SESSION_ID).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(ptyRegistry.listForTask('s1')).toEqual([]);
    ptyRegistry.releasePage(page as never);
    expect(ptyRegistry.has('scaffold:s1')).toBe(false);
    vi.unstubAllEnvs();
  });
});

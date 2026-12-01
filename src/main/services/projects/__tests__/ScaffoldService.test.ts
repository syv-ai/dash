import * as os from 'os';
import { describe, it, expect, vi } from 'vitest';
import { detectCreatedFolder, killAllScaffolds, startScaffold } from '../ScaffoldService';
import type { StartScaffoldArgs } from '../ScaffoldService';

const spawned = vi.hoisted(() => [] as { kill: ReturnType<typeof vi.fn> }[]);
vi.mock('node-pty', () => ({
  spawn: () => {
    const proc = { kill: vi.fn(), onData: vi.fn(), onExit: vi.fn(), write: vi.fn() };
    spawned.push(proc);
    return proc;
  },
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));

describe('detectCreatedFolder', () => {
  it('returns the single new entry', () => {
    expect(detectCreatedFolder(['a', 'b'], ['a', 'b', 'my-pkg'])).toBe('my-pkg');
  });

  it('returns null when nothing new appeared', () => {
    expect(detectCreatedFolder(['a'], ['a'])).toBeNull();
  });

  it('returns null when multiple new entries appeared (ambiguous)', () => {
    expect(detectCreatedFolder([], ['x', 'y'])).toBeNull();
  });

  it('ignores entries that disappeared', () => {
    expect(detectCreatedFolder(['a', 'b'], ['a', 'new'])).toBe('new');
  });
});

describe('killAllScaffolds', () => {
  it('kills every generator still running, once', async () => {
    const args: Omit<StartScaffoldArgs, 'sessionId'> = {
      command: ['gen'],
      cwd: os.tmpdir(),
      detect: 'dest',
      dest: null,
      cols: 80,
      rows: 24,
    };
    await startScaffold({ ...args, sessionId: 's1' });
    await startScaffold({ ...args, sessionId: 's2' });

    killAllScaffolds();
    killAllScaffolds();

    expect(spawned.map((p) => p.kill.mock.calls.length)).toEqual([1, 1]);
  });
});

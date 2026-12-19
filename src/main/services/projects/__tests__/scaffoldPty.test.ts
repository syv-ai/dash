import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { broadcast } from '@main/utils/broadcast';
import { detectCreatedFolder, killAllScaffolds, startScaffold } from '../scaffoldPty';
import type { StartScaffoldArgs } from '../scaffoldPty';

type Exit = (e: { exitCode: number }) => void;
const spawned = vi.hoisted(() => [] as { kill: ReturnType<typeof vi.fn>; exit: Exit }[]);
vi.mock('node-pty', () => ({
  spawn: () => {
    const proc = {
      kill: vi.fn(),
      exit: (() => {}) as Exit,
      onData: vi.fn(),
      onExit: (cb: Exit) => (proc.exit = cb),
      write: vi.fn(),
    };
    spawned.push(proc);
    return proc;
  },
}));
vi.mock('@main/utils/broadcast', () => ({ broadcast: vi.fn() }));

let tmp: string;
beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-scaffold-')));
  spawned.length = 0;
  vi.mocked(broadcast).mockClear();
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const args = (over: Partial<StartScaffoldArgs> = {}): StartScaffoldArgs => ({
  sessionId: 's1',
  command: ['gen'],
  cwd: tmp,
  detect: 'dest',
  dest: null,
  cols: 80,
  rows: 24,
  ...over,
});
const exits = () => vi.mocked(broadcast).mock.calls.filter(([c]) => c === 'scaffold:exit');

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

describe("a generator's exit", () => {
  it('names the destination it was given, once that exists', async () => {
    const dest = path.join(tmp, 'my-pkg');
    await startScaffold(args({ detect: 'dest', dest }));
    fs.mkdirSync(dest);
    spawned[0]!.exit({ exitCode: 0 });
    expect(exits()).toEqual([
      ['scaffold:exit', { sessionId: 's1', exitCode: 0, resultPath: dest }],
    ]);
  });

  it('names the one folder it created, by the listing before and after', async () => {
    fs.mkdirSync(path.join(tmp, 'already-there'));
    await startScaffold(args({ detect: 'diff' }));
    fs.mkdirSync(path.join(tmp, 'my-pkg'));
    spawned[0]!.exit({ exitCode: 0 });
    expect(exits()).toEqual([
      ['scaffold:exit', { sessionId: 's1', exitCode: 0, resultPath: path.join(tmp, 'my-pkg') }],
    ]);
  });

  it('names nothing when the generator failed', async () => {
    await startScaffold(args({ detect: 'diff' }));
    fs.mkdirSync(path.join(tmp, 'half-made'));
    spawned[0]!.exit({ exitCode: 1 });
    expect(exits()).toEqual([
      ['scaffold:exit', { sessionId: 's1', exitCode: 1, resultPath: null }],
    ]);
  });
});

describe('killAllScaffolds', () => {
  it('kills every generator still running, once', async () => {
    await startScaffold(args({ sessionId: 's1' }));
    await startScaffold(args({ sessionId: 's2' }));

    killAllScaffolds();
    killAllScaffolds();

    expect(spawned.map((p) => p.kill.mock.calls.length)).toEqual([1, 1]);
  });
});

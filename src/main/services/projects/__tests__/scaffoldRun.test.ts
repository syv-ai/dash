import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { detectCreatedFolder, startScaffold } from '../scaffoldRun';
import type { ScaffoldDeps, StartScaffoldArgs } from '../scaffoldRun';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');

let tmp: string;
beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dash-scaffold-')));
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

const args = (over: Partial<StartScaffoldArgs> = {}): StartScaffoldArgs => ({
  sessionId: 's1',
  command: ['gen', '--flag'],
  cwd: tmp,
  detect: 'dest',
  dest: null,
  cols: 80,
  rows: 24,
  ...over,
});

function fakeOwner() {
  return { send: vi.fn(), isDestroyed: () => false };
}
type Owner = ReturnType<typeof fakeOwner>;
const sent = (owner: Owner, channel: string) =>
  owner.send.mock.calls.filter(([c]) => c === channel).map(([, payload]) => payload);

/** A PTY start that records what it was asked, and lets the test end the process. */
function fakePty() {
  let exit: Parameters<ScaffoldDeps['startPty']>[0]['onExit'] = () => {};
  const startPty = vi.fn<ScaffoldDeps['startPty']>(async (options) => {
    exit = options.onExit;
    return { reattached: false };
  });
  return {
    startPty,
    exit: (exitCode: number, owner: Owner | null) => exit({ exitCode }, owner as never),
  };
}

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

describe('startScaffold', () => {
  it("runs the generator in a PTY the window owns, at the wizard session's id", async () => {
    const owner = fakeOwner();
    const pty = fakePty();
    await startScaffold(args(), owner as never, pty);
    expect(pty.startPty).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'scaffold:s1',
        command: 'gen',
        args: ['--flag'],
        cwd: tmp,
        cols: 80,
        rows: 24,
        owner,
      }),
    );
  });

  it('tells only the window that owns it of the exit', async () => {
    const owner = fakeOwner();
    const pty = fakePty();
    await startScaffold(args(), owner as never, pty);
    pty.exit(0, owner);
    expect(sent(owner, 'scaffold:exit')).toEqual([
      { sessionId: 's1', exitCode: 0, resultPath: null },
    ]);
  });

  it('a generator that cannot start says why in its terminal, and exits 1', async () => {
    const owner = fakeOwner();
    await startScaffold(args(), owner as never, {
      startPty: async () => {
        throw new Error('node-pty failed to load');
      },
    });
    expect(String(sent(owner, 'pty:data:scaffold:s1')[0])).toContain('node-pty failed to load');
    expect(sent(owner, 'scaffold:exit')).toEqual([
      { sessionId: 's1', exitCode: 1, resultPath: null },
    ]);
  });
});

describe("a generator's exit", () => {
  const exitOf = async (over: Partial<StartScaffoldArgs>, made: () => void, exitCode: number) => {
    const owner = fakeOwner();
    const pty = fakePty();
    await startScaffold(args(over), owner as never, pty);
    made();
    pty.exit(exitCode, owner);
    return sent(owner, 'scaffold:exit');
  };

  it('names the destination it was given, once that exists', async () => {
    const dest = path.join(tmp, 'my-pkg');
    expect(await exitOf({ detect: 'dest', dest }, () => fs.mkdirSync(dest), 0)).toEqual([
      { sessionId: 's1', exitCode: 0, resultPath: dest },
    ]);
  });

  it('names the one folder it created, by the listing before and after', async () => {
    fs.mkdirSync(path.join(tmp, 'already-there'));
    const made = () => fs.mkdirSync(path.join(tmp, 'my-pkg'));
    expect(await exitOf({ detect: 'diff' }, made, 0)).toEqual([
      { sessionId: 's1', exitCode: 0, resultPath: path.join(tmp, 'my-pkg') },
    ]);
  });

  it('names nothing when the generator failed', async () => {
    const made = () => fs.mkdirSync(path.join(tmp, 'half-made'));
    expect(await exitOf({ detect: 'diff' }, made, 1)).toEqual([
      { sessionId: 's1', exitCode: 1, resultPath: null },
    ]);
  });
});

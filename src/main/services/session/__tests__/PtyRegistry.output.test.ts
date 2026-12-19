import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { PtyRegistry, type PtyKind } from '../PtyRegistry';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');

/** A process that keeps printing after it is signalled, until the test ends it. */
function fakeProc() {
  const data = new Set<(d: string) => void>();
  const exits = new Set<(e: { exitCode: number }) => void>();
  return {
    kill: vi.fn(),
    write: vi.fn(),
    resize: vi.fn(),
    onData: (cb: (d: string) => void) => {
      data.add(cb);
      return { dispose: () => data.delete(cb) };
    },
    onExit: (cb: (e: { exitCode: number }) => void) => {
      exits.add(cb);
      return { dispose: () => exits.delete(cb) };
    },
    print: (d: string) => data.forEach((cb) => cb(d)),
  };
}

let procs: ReturnType<typeof fakeProc>[];
let ptys: PtyRegistry;
const owner = { send: vi.fn(), isDestroyed: () => false };
const shown = (id: string) =>
  owner.send.mock.calls
    .filter(([c]) => c === `pty:data:${id}`)
    .map(([, d]) => d)
    .join('');

function spawn(id: string, kind: PtyKind) {
  ptys.spawn({
    id,
    kind,
    file: 'x',
    args: [],
    cwd: '/tmp',
    cols: 80,
    rows: 24,
    env: {},
    owner: owner as never,
  });
  return procs.at(-1)!;
}

beforeEach(() => {
  vi.useFakeTimers();
  procs = [];
  owner.send.mockClear();
  const spawnFake = () => {
    procs.push(fakeProc());
    return procs.at(-1);
  };
  ptys = new PtyRegistry({ loadPty: () => ({ spawn: spawnFake }) as never });
});
afterEach(() => vi.useRealTimers());

describe('output after a removal', () => {
  it("a stopped service's shutdown messages still reach its tab while it ends", async () => {
    const service = spawn('service:t1:web', 'service');
    void ptys.kill('service:t1:web');
    service.print('Stopping… done\r\n');
    await vi.advanceTimersByTimeAsync(20);
    expect(shown('service:t1:web')).toBe('Stopping… done\r\n');
  });

  it("an attach client's is dropped: the pane's next client owns the stream", async () => {
    const client = spawn('t1', 'agent');
    void ptys.kill('t1');
    client.print('bye\r\n');
    await vi.advanceTimersByTimeAsync(20);
    expect(shown('t1')).toBe('');
  });

  it("a replaced PTY's is dropped, whatever its kind", async () => {
    const old = spawn('service:t1:web', 'service');
    const next = spawn('service:t1:web', 'service');
    old.print('old\r\n');
    next.print('new\r\n');
    await vi.advanceTimersByTimeAsync(20);
    expect(shown('service:t1:web')).toBe('new\r\n');
  });
});

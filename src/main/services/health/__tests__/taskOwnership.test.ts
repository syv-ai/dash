import { describe, expect, it } from 'vitest';
import { processOwnership, type TaskOwned } from '../taskOwnership';
import { background, RESTART_SESSIONS, restartTree } from './helpers/restartTree';

interface Row {
  pid: number;
  ppid: number;
  command?: string;
}
const row = (pid: number, ppid: number, command = `run ${pid}`): Row => ({ pid, ppid, command });

const SESSION = 'claude bg-spare --bg-spare /tmp/s.sock';
const HOST = 'claude bg-pty-host --bg-pty-host /tmp/p.sock';
const SUPERVISOR = '/Users/me/.local/bin/claude daemon run';

/** 2 pty host ── 3 the task's session, with `started` under it. */
const session = (...started: Row[]): Row[] => [row(2, 1, HOST), row(3, 2, SESSION), ...started];
const DASH = 900;
const owned = (rows: Row[], listed: number[] = []): TaskOwned =>
  processOwnership(rows, { listed: background(3, ...listed) }).task(3);
const sorted = (pids: Iterable<number>) => [...pids].sort((a, b) => a - b);

describe('what a task owns', () => {
  it('is everything its session started, a nested claude and an attach client too', () => {
    const got = owned(
      session(
        row(10, 3, 'zsh -c dev'),
        row(11, 10, 'electron .'),
        row(12, 11, 'claude attach x'),
        row(20, 3, 'node mcp.js'),
        row(30, 3, 'claude -p review'),
        row(31, 30, 'node hook.js'),
      ),
    );
    expect(sorted(got.pids)).toEqual([10, 11, 12, 20, 30, 31]);
    expect(sorted(got.tops)).toEqual([10, 20, 30]);
    expect(got.doubt).toBeNull();
  });

  it('leaves out a supervisor that came to hang under it, and every session under that one, whether it is listed or not', () => {
    const ownership = processOwnership(restartTree, { listed: RESTART_SESSIONS });
    expect(ownership.task(200)).toEqual({
      pids: new Set([210, 211, 212, 213, 220, 260]),
      tops: [210, 260],
      doubt: null,
    });
    expect(sorted(ownership.task(232).pids)).toEqual([233]);
    // The supervisor's own pid is no session's, so only its name can cut it.
    const unlisted = processOwnership(restartTree, { listed: [] });
    expect(unlisted.task(200)).toEqual(ownership.task(200));
  });

  it.each([
    ['the supervisor', SUPERVISOR],
    ['a pty host', HOST],
    ['a session', SESSION],
  ])('leaves out %s as a direct child, with what is under it', (_what, command) => {
    const got = owned(session(row(10, 3, command), row(11, 10), row(20, 3)));
    expect(sorted(got.pids)).toEqual([20]);
    expect(got.tops).toEqual([20]);
  });

  it('leaves out a listed session however its command reads', () => {
    const got = owned(session(row(10, 3), row(11, 10, 'claude -p x'), row(12, 11)), [11]);
    expect(sorted(got.pids)).toEqual([10]);
  });

  it('counts a process on the pid a stopped session is still listed with', () => {
    const listed = [...background(3), { pid: 10, background: true, running: false }];
    const got = processOwnership(session(row(10, 3)), { listed }).task(3);
    expect(sorted(got.pids)).toEqual([10]);
  });

  it('leaves out what moved to another parent, as nothing ties it to the task', () => {
    const got = owned([...session(row(10, 3)), row(40, 1, 'node vite')]);
    expect(sorted(got.pids)).toEqual([10]);
  });

  it('is nothing without its session in the listing', () => {
    expect(owned([])).toEqual({ pids: new Set(), tops: [], doubt: null });
    expect(owned([row(10, 3)]).pids.size).toBe(0);
  });

  it('ends on a parent loop and on a process that is its own parent', () => {
    const rows = [row(DASH, 11, 'Dash'), row(10, DASH), row(11, 10), row(20, 20)];
    const ownership = processOwnership(rows, { listed: [] });
    expect(sorted(ownership.below(DASH))).toEqual([10, 11]);
    expect(ownership.below(20).size).toBe(0);
  });
});

describe('a `claude` somebody runs in a terminal', () => {
  const interactive = (pid: number) => ({ pid, background: false, running: true });

  it('counts where it hangs, with what it runs: to Dash, or to the task whose shell started it', () => {
    const rows = [
      row(DASH, 1, 'Dash'),
      row(50, DASH, 'zsh'),
      row(51, 50, 'claude'),
      row(52, 51, 'node mcp.js'),
      ...session(row(10, 3, 'zsh'), row(11, 10, 'claude'), row(12, 11, 'node mcp.js')),
    ];
    const listed = [...background(3), interactive(51), interactive(11)];
    const ownership = processOwnership(rows, { listed });
    expect(sorted(ownership.below(DASH))).toEqual([50, 51, 52]);
    expect(sorted(ownership.task(3).pids)).toEqual([10, 11, 12]);
    expect(ownership.task(3).doubt).toBeNull();
  });
});

describe('what Dash holds', () => {
  it('leaves out a supervisor that hangs under its own attach client', () => {
    const rows = restartTree.map((r) => (r.pid === 230 ? { ...r, ppid: 110 } : r));
    const ownership = processOwnership(rows, { listed: RESTART_SESSIONS });
    expect(sorted(ownership.below(100))).toEqual([101, 110]);
  });
});

describe("the session's own process", () => {
  it('holds nothing, and says why, when it reads as another program: its pid was given again', () => {
    expect(owned([row(2, 1, HOST), row(3, 2, 'vim notes'), row(10, 3)])).toEqual({
      pids: new Set(),
      tops: [],
      doubt: 'session-not-claude',
    });
  });

  it.each(['claude --model opus --resume x', 'claude', 'claude renamed --x'])(
    'is Claude Code’s when it reads `%s`',
    (command) => {
      const got = owned([row(2, 1, HOST), row(3, 2, command), row(10, 3)]);
      expect(got).toMatchObject({ pids: new Set([10]), doubt: null });
    },
  );
});

it.each([
  ["a person's own claude that reads as another program", { pid: 40, background: false }],
  ['pid 1, as a stub may', { pid: 1, background: true }],
])('counts what a task holds also when Claude Code lists %s', (_what, other) => {
  const rows = [row(1, 0, '/sbin/launchd'), ...session(row(10, 3)), row(40, 1, 'bun /x/cli.js')];
  const listed = [...background(3), { ...other, running: true }];
  const got = processOwnership(rows, { listed }).task(3);
  expect(got).toEqual({ pids: new Set([10]), tops: [10], doubt: null });
});

import { describe, expect, it } from 'vitest';
import { processOwnership, type TaskOwned } from '../taskOwnership';
import { RESTART_SESSION_PIDS, renamed, restartTree } from './helpers/restartTree';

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
const owned = (rows: Row[], listed: number[] = [], dashPid = DASH): TaskOwned =>
  processOwnership(rows, { sessionPids: new Set([3, ...listed]), dashPid }).task(3);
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
    expect(got).toMatchObject({ dashTop: null, doubt: null });
  });

  it('leaves out a supervisor that came to hang under it, and every session under that one, whether it is listed or not', () => {
    const facts = { sessionPids: RESTART_SESSION_PIDS, dashPid: 100 };
    const ownership = processOwnership(restartTree, facts);
    expect(ownership.task(200)).toEqual({
      pids: new Set([210, 211, 212, 213, 220, 260]),
      tops: [210, 260],
      dashTop: null,
      doubt: null,
    });
    expect(sorted(ownership.task(232).pids)).toEqual([233]);
    // The supervisor's own pid is no session's, so only its name can cut it.
    const unlisted = processOwnership(restartTree, { ...facts, sessionPids: new Set() });
    expect(unlisted.task(200)).toEqual(ownership.task(200));
  });

  it.each([
    ['the supervisor', SUPERVISOR],
    ['a pty host', HOST],
    ['a session', SESSION],
  ])('leaves out %s as a direct child, with what is under it', (_what, command) => {
    // The host here hangs from the session itself, which is no supervisor's place.
    const got = owned(session(row(10, 3, command), row(11, 10), row(20, 3)));
    expect(sorted(got.pids)).toEqual([20]);
    expect(got.tops).toEqual([20]);
  });

  it('leaves out a listed session however its command reads', () => {
    const got = owned(session(row(10, 3), row(11, 10, 'claude -p x'), row(12, 11)), [11]);
    expect(sorted(got.pids)).toEqual([10]);
  });

  it('leaves out what moved to another parent, as nothing ties it to the task', () => {
    const got = owned([...session(row(10, 3)), row(40, 1, 'node vite')]);
    expect(sorted(got.pids)).toEqual([10]);
  });

  it('is nothing without its session in the listing', () => {
    expect(owned([])).toEqual({ pids: new Set(), tops: [], dashTop: null, doubt: null });
    expect(owned([row(10, 3)]).pids.size).toBe(0);
  });

  it('ends on a parent loop and on a process that is its own parent', () => {
    const got = owned([row(3, 11, SESSION), row(10, 3), row(11, 10), row(DASH, DASH)]);
    expect(sorted(got.pids)).toEqual([10, 11]);
  });
});

describe('the Dash that measures, run by the task', () => {
  const tree = session(row(10, 3, 'pnpm dev'), row(11, 10), row(DASH, 11, 'Dash'), row(20, 3));

  it('is counted, and named by the direct child it runs under', () => {
    const got = owned(tree);
    expect(sorted(got.pids)).toEqual([10, 11, 20, DASH]);
    expect(got.dashTop).toBe(10);
  });

  it('is named also with a supervisor between the two, and when it is the direct child', () => {
    const cut = session(row(10, 3), row(11, 10, SUPERVISOR), row(DASH, 11, 'Dash'));
    expect(owned(cut)).toMatchObject({ pids: new Set([10]), dashTop: 10 });
    expect(owned(session(row(DASH, 3, 'Dash'))).dashTop).toBe(DASH);
  });
});

describe('what Dash holds', () => {
  it('leaves out a supervisor that hangs under its own attach client', () => {
    const rows = restartTree.map((r) => (r.pid === 230 ? { ...r, ppid: 110 } : r));
    const ownership = processOwnership(rows, { sessionPids: RESTART_SESSION_PIDS, dashPid: 100 });
    expect(sorted(ownership.below(100))).toEqual([101, 110]);
  });
});

describe('a doubt, which holds back every signal', () => {
  it("is there when the session's pid is another program's, and then nothing is owned", () => {
    expect(owned([row(2, 1, HOST), row(3, 2, 'vim notes'), row(10, 3)])).toEqual({
      pids: new Set(),
      tops: [],
      dashTop: null,
      doubt: { why: 'session-not-claude' },
    });
  });

  it.each([
    [
      'the session',
      [row(2, 1, HOST), row(3, 2, 'claude bg-worker --x')],
      { at: 'session', value: 'bg-worker' },
    ],
    ['the session, with no subcommand', [row(2, 1, HOST), row(3, 2, 'claude')], { at: 'session' }],
    [
      "the session's pty host",
      [row(2, 1, 'claude bg-relay --x'), row(3, 2, SESSION)],
      { at: 'session-parent', value: 'bg-relay' },
    ],
    [
      'a parent that is not Claude Code, which it does not quote',
      [row(2, 1, 'zsh secret'), row(3, 2, SESSION)],
      { at: 'session-parent' },
    ],
    ['a parent that is not listed', [row(3, 2, SESSION)], { at: 'session-parent' }],
    [
      'the supervisor, seen from any pty host under it',
      [...session(), row(50, 1, 'claude overseer run'), row(51, 50, HOST)],
      { at: 'pty-host-parent', value: 'overseer' },
    ],
  ])('is there when Claude Code names %s otherwise', (_what, rows, doubt) => {
    const got = owned([...rows, row(10, 3)]);
    expect(got.doubt).toEqual({ why: 'unknown-shape', ...doubt });
    // The figures still count what the session runs.
    expect(sorted(got.pids)).toEqual([10]);
  });

  it.each([
    ['the supervisor', row(1, 0, SUPERVISOR)],
    ['pid 1', row(1, 0, '/sbin/launchd')],
    ['a user systemd', row(1, 0, '/usr/lib/systemd/systemd --user')],
  ])('is not there for a pty host under %s', (_what, parent) => {
    expect(owned([parent, ...session()]).doubt).toBeNull();
  });

  it.each([
    ['daemon', 'pty-host-parent'],
    ['bg-pty-host', 'session-parent'],
    ['bg-spare', 'session'],
  ])(
    'is there on the restarted tree with `%s` renamed, which still cuts listed sessions',
    (name, at) => {
      const rows = renamed(restartTree, name, 'renamed');
      const got = processOwnership(rows, { sessionPids: RESTART_SESSION_PIDS, dashPid: 100 }).task(
        200,
      );
      expect(got.doubt).toEqual({ why: 'unknown-shape', at, value: 'renamed' });
      for (const pid of [232, 233, 242, 243]) expect(got.pids).not.toContain(pid);
    },
  );
});

describe('whether a process of a task may still be ended', () => {
  const rows = [
    ...session(row(10, 3, 'pnpm dev'), row(DASH, 10, 'Dash'), row(20, 3)),
    row(30, 1, SUPERVISOR),
    row(31, 1, 'claude -p x'),
  ];
  const ownership = processOwnership(rows, { sessionPids: new Set([31]), dashPid: DASH });

  it.each([
    ['one of its own', 20, true],
    ['one that is the supervisor by now', 30, false],
    ['one that is a listed session by now', 31, false],
    ['one this Dash runs under', 10, false],
    ['this Dash', DASH, false],
  ])('%s: %s', (_what, pid, expected) => {
    expect(ownership.mayEnd(pid)).toBe(expected);
  });
});

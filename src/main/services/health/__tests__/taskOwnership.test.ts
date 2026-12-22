import { describe, expect, it } from 'vitest';
import { processOwnership, type TaskOwned } from '../taskOwnership';
import { background, isNewer, RESTART_SESSIONS, renamed, restartTree } from './helpers/restartTree';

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
  processOwnership(rows, { listed: background(3, ...listed), dashPid }).task(3);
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
    const facts = { listed: RESTART_SESSIONS, dashPid: 100 };
    const ownership = processOwnership(restartTree, facts);
    expect(ownership.task(200)).toEqual({
      pids: new Set([210, 211, 212, 213, 220, 260]),
      tops: [210, 260],
      dashTop: null,
      doubt: null,
    });
    expect(sorted(ownership.task(232).pids)).toEqual([233]);
    // The supervisor's own pid is no session's, so only its name can cut it.
    const unlisted = processOwnership(restartTree, { ...facts, listed: [] });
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
    const ownership = processOwnership(rows, { listed, dashPid: DASH });
    expect(sorted(ownership.below(DASH))).toEqual([50, 51, 52]);
    expect(sorted(ownership.task(3).pids)).toEqual([10, 11, 12]);
    expect(ownership.task(3).doubt).toBeNull();
  });
});

describe('what Dash holds', () => {
  it('leaves out a supervisor that hangs under its own attach client', () => {
    const rows = restartTree.map((r) => (r.pid === 230 ? { ...r, ppid: 110 } : r));
    const ownership = processOwnership(rows, { listed: RESTART_SESSIONS, dashPid: 100 });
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
  ])(
    'is there on the restarted tree with `%s` renamed, which still cuts listed sessions',
    (name, at) => {
      const rows = renamed(restartTree, name, 'renamed');
      const got = processOwnership(rows, { listed: RESTART_SESSIONS, dashPid: 100 }).task(200);
      expect(got.doubt).toEqual({ why: 'unknown-shape', at, value: 'renamed' });
      for (const pid of [232, 233, 242, 243]) expect(got.pids).not.toContain(pid);
    },
  );

  it.each(['claude --model opus --resume x', 'claude', 'claude renamed --x'])(
    'is not there for a session under a pty host that reads `%s`',
    (command) => {
      expect(owned([row(2, 1, HOST), row(3, 2, command)]).doubt).toBeNull();
    },
  );

  it('is not there for a pty host another one has just forked', () => {
    expect(owned(session(row(50, 1, HOST), row(51, 50, HOST))).doubt).toBeNull();
  });

  const restarted = (tree: typeof restartTree, listed = RESTART_SESSIONS) =>
    processOwnership(tree, { listed, dashPid: 100 }).task(200);
  const newer = (...names: string[]) =>
    names.reduce((tree, name) => renamed(tree, name, `new-${name}`, isNewer), restartTree);

  it.each([
    ['the supervisor and the pty host', newer('daemon', 'bg-pty-host'), 'listed-session-parent'],
    [
      'its binary',
      restartTree.map((r) =>
        isNewer(r) ? { ...r, command: r.command.replace(/^\S*claude/, 'anthropic') } : r,
      ),
      'listed-session',
    ],
    [
      'the binary of the supervisor and the pty host',
      restartTree.map((r) =>
        [230, 231, 241, 251].includes(r.pid) ? { ...r, command: 'anthropic x' } : r,
      ),
      'listed-session-parent',
    ],
    [
      'the binary of the supervisor',
      restartTree.map((r) => (r.pid === 230 ? { ...r, command: 'anthropic x' } : r)),
      'pty-host-parent',
    ],
  ])(
    'is there when only a newer version, under the task, names %s otherwise',
    (_what, tree, at) => {
      expect(restarted(tree).doubt).toMatchObject({ why: 'unknown-shape', at });
    },
  );

  it('is there for every task when a listed session reads as another program', () => {
    const rows = [...session(row(10, 3)), row(40, 1, 'bun cli.js')];
    const listed = [...background(3), { pid: 40, background: false, running: true }];
    const at = (all: typeof listed) =>
      processOwnership(rows, { listed: all, dashPid: DASH }).task(3).doubt;
    expect(at(listed)).toEqual({ why: 'unknown-shape', at: 'listed-session' });
    // A stopped session's pid may be anything by now.
    expect(at(listed.map((s) => (s.pid === 40 ? { ...s, running: false } : s)))).toBeNull();
  });

  it.each([SESSION, 'claude --model opus'])(
    'is not there for a session another one, reading `%s`, started itself',
    (command) => {
      const rows = [row(2, 1, HOST), row(3, 2, command), row(10, 3, 'claude -p x')];
      const listed = [...background(3), { pid: 10, background: false, running: true }];
      expect(processOwnership(rows, { listed, dashPid: DASH }).task(3).doubt).toBeNull();
    },
  );

  it('is not there on the tree seen on a real machine', () => {
    const spare = 'claude bg-spare --bg-spare /tmp/cc-daemon-501/x/spare/a.claim.sock';
    const host = `claude bg-pty-host --bg-pty-host /tmp/cc-daemon-501/x/spare/a.pty.sock 200 50 -- /Users/me/.local/share/claude/versions/2.1.353 --bg-spare x`;
    const rows = [
      row(55499, 1, '/Users/me/.local/bin/claude daemon run --first-version=2.1.353'),
      row(7245, 1, host),
      row(7255, 7245, spare),
      row(26887, 1, host),
      row(26905, 26887, spare),
      row(9357, 55499, host),
      row(9375, 9357, spare),
      row(50027, 55499, host),
      row(50038, 50027, spare),
      row(7928, 26905, '/bin/zsh -c source x.sh'),
      row(7937, 7928, '/bin/zsh -c source x.sh'),
      row(24930, 24928, '/x/Electron.app/Contents/MacOS/Electron . --dev'),
      row(90044, 24930, '/Users/me/.local/bin/claude attach dcbf4608'),
    ];
    const facts = { listed: background(7255, 9375, 26905), dashPid: 24930 };
    const ownership = processOwnership(rows, facts);
    expect([7255, 9375, 26905].map((pid) => ownership.task(pid).doubt)).toEqual([null, null, null]);
    expect(ownership.task(26905).pids).toEqual(new Set([7928, 7937]));
  });
});

describe('what of a task may be ended', () => {
  const rows = [
    ...session(row(10, 3, 'pnpm dev'), row(DASH, 10, 'Dash'), row(20, 3), row(21, 20)),
    row(30, 1, SUPERVISOR),
    row(31, 1, 'claude -p x'),
    row(32, 31),
    row(33, 32),
    row(40, 3, 'zsh'),
    row(41, 40, 'claude'),
    row(42, 41),
  ];
  const listed = [
    ...background(3),
    { pid: 31, background: true, running: false },
    { pid: 41, background: false, running: true },
  ];
  const ownership = processOwnership(rows, { listed, dashPid: DASH });

  it.each([
    ['one of its own, with what is under it', 20, [20, 21]],
    ['one that is the supervisor by now', 30, []],
    ['one that is a stopped session with a pid by now', 31, []],
    ['one under such a session', 33, []],
    ['one this Dash runs under', 10, []],
    ["a shell, without the person's own claude in it", 40, [40]],
    ["the person's own claude", 41, []],
    ['its session', 3, []],
  ])('%s', (_what, pid, expected) => {
    expect(sorted(ownership.endable([pid], 3))).toEqual(expected);
  });
});

import { describe, expect, it } from 'vitest';
import { parsePs } from '../host/ps';
import { processOwnership, type TaskOwned } from '../taskOwnership';
import { background, RESTART_SESSIONS, restartTree } from './helpers/restartTree';

interface Row {
  pid: number;
  ppid: number;
  command?: string;
  leadsSession?: boolean;
  sid?: number;
}
const row = (pid: number, ppid: number, command = `run ${pid}`): Row => ({
  pid,
  ppid,
  command,
  leadsSession: false,
});
const leader = (...of: Parameters<typeof row>): Row => ({ ...row(...of), leadsSession: true });

const SESSION = 'claude bg-spare --bg-spare /tmp/s.sock';
const HOST = 'claude bg-pty-host --bg-pty-host /tmp/p.sock';
const SUPERVISOR = '/Users/me/.local/bin/claude daemon run';

/** 2 pty host ── 3 the task's session, with `started` under it. */
const session = (...started: Row[]): Row[] => [row(2, 1, HOST), row(3, 2, SESSION), ...started];
const DASH = 900;
const owned = (rows: Row[], listed: number[] = []): TaskOwned =>
  processOwnership(rows, { listed: background(3, ...listed), dashPid: DASH }).task(3);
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
    const ownership = processOwnership(restartTree, { listed: RESTART_SESSIONS, dashPid: 100 });
    expect(ownership.task(200)).toEqual({
      pids: new Set([210, 211, 212, 213, 220, 260]),
      tops: [210, 260],
      dashTop: null,
      doubt: null,
    });
    expect(sorted(ownership.task(232).pids)).toEqual([233]);
    // The supervisor's own pid is no session's, so only its name can cut it.
    const unlisted = processOwnership(restartTree, { listed: [], dashPid: 100 });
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
    const got = processOwnership(session(row(10, 3)), { listed, dashPid: DASH }).task(3);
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
    const rows = [row(DASH, 11, 'Dash'), row(10, DASH), row(11, 10), row(20, 20)];
    const ownership = processOwnership(rows, { listed: [], dashPid: 1 });
    expect(sorted(ownership.below(DASH))).toEqual([10, 11]);
    expect(ownership.below(20).size).toBe(0);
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

describe("the session's own process", () => {
  it('holds nothing, and says why, when it reads as another program: its pid was given again', () => {
    expect(owned([row(2, 1, HOST), row(3, 2, 'vim notes'), row(10, 3)])).toEqual({
      pids: new Set(),
      tops: [],
      dashTop: null,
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
  const got = processOwnership(rows, { listed, dashPid: DASH }).task(3);
  expect(got).toEqual({ pids: new Set([10]), tops: [10], dashTop: null, doubt: null });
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

  const NAMES = /^\S*claude \S+/;
  /** The restarted tree with Claude Code's own processes under names nobody knows. */
  const unknown = restartTree.map((r) =>
    r.pid === 200 ? r : { ...r, command: r.command.replace(NAMES, 'x y') },
  );
  it.each([
    ['as it is', restartTree, [200, 232, 242]],
    ['with every name new and no listing', unknown, []],
    ['with every name new and a session missing from the listing', unknown, [200, 242]],
    [
      'with every name new and only an unlisted spare under the supervisor',
      unknown.filter((r) => ![231, 232, 233, 241, 242, 243].includes(r.pid)),
      [200],
    ],
  ])("leaves Claude Code's own alone on the restarted tree %s", (_what, rows, pids) => {
    const { endable } = processOwnership(rows, { listed: background(...pids), dashPid: 100 });
    expect(sorted(endable([210], 200))).toEqual([210, 211, 212, 213]);
  });

  it('is what a process given to end runs in its own kernel session, led by it or not', () => {
    const rows = session(
      leader(10, 3, 'zsh -c dev'),
      row(11, 10),
      leader(12, 11, 'node vite'),
      row(13, 12),
      row(20, 3, 'node mcp.js'),
      leader(21, 20),
    );
    const { endable } = processOwnership(rows, { listed: background(3), dashPid: DASH });
    expect(sorted(endable([10], 3))).toEqual([10, 11]);
    expect(sorted(endable([20], 3))).toEqual([20]);
  });

  it('is never the session, by its pid alone', () => {
    const rows = [row(2, 1, 'x y'), row(3, 2, 'claude'), row(10, 3)];
    const { endable } = processOwnership(rows, { listed: [], dashPid: DASH });
    expect(sorted(endable([3, 10], 3))).toEqual([10]);
  });

  it('takes a process that does not say for a leader', () => {
    const rows = session(row(10, 3), { ...row(11, 10), leadsSession: undefined }, row(12, 11));
    const { endable } = processOwnership(rows, { listed: background(3), dashPid: DASH });
    expect(sorted(endable([10], 3))).toEqual([10]);
  });

  it('is no process whose kernel session is not its parent’s, as an orphan’s a subreaper took in', () => {
    const of = (r: Row, sid: number): Row => ({ ...r, sid });
    const rows = [
      of(row(2, 1, 'claude bg-pty-host x'), 2),
      of(row(3, 2, 'claude bg-spare x'), 3),
      of(leader(10, 3), 10),
      of(row(11, 10), 10),
      of(row(12, 10), 99),
      of(row(13, 12), 99),
    ];
    const { endable, leftApart } = processOwnership(rows, { listed: background(3), dashPid: DASH });
    expect(sorted(endable([10], 3))).toEqual([10, 11]);
    expect(sorted(leftApart(endable([10], 3)))).toEqual([12, 13]);
  });

  it.each([
    ['the supervisor, that runs the session itself', [row(20, 10, 'x y'), leader(21, 20, 'x y')]],
    [
      'the supervisor, above a pty host',
      [row(20, 10, 'x y'), row(22, 20, 'x y'), leader(21, 22, 'x y')],
    ],
  ])('is never what runs a listed background session: %s', (_what, under) => {
    const rows = session(leader(10, 3), row(11, 10), row(19, 10), ...under, row(30, 20));
    const listed = background(3, 21);
    const { endable } = processOwnership(rows, { listed, dashPid: DASH });
    const ends = sorted(endable([10], 3));
    for (const kept of [20, 21, 22, 30]) expect(ends).not.toContain(kept);
    expect(sorted(endable([20], 3))).toEqual([]);
  });

  it("is no supervisor under a name nobody knows that is the session's own child", () => {
    const rows = session(leader(20, 3, 'x y'), leader(21, 20, 'x y'), row(22, 20, 'x y'));
    const { endable } = processOwnership(rows, { listed: background(3, 21), dashPid: DASH });
    expect(sorted(endable([20], 3))).toEqual([]);
  });

  it('is what an orphan runs too, under a subreaper that runs the supervisor as well', () => {
    const rows = [
      leader(1200, 1, 'systemd --user'),
      leader(20, 1200, 'x y'),
      leader(21, 20, 'x y'),
      row(10, 1200),
      row(11, 10),
    ];
    const { endable } = processOwnership(rows, { listed: background(21), dashPid: DASH });
    expect(sorted(endable([10], 3))).toEqual([10, 11]);
    expect(sorted(endable([20, 1200], 3))).toEqual([]);
  });

  it('goes by where a background session hangs, not a person’s own in a terminal', () => {
    const rows = session(leader(10, 3, 'zsh'), leader(11, 10, 'x y'), row(12, 10));
    const listed = [...background(3), { pid: 11, background: false, running: true }];
    const { endable } = processOwnership(rows, { listed, dashPid: DASH });
    expect(sorted(endable([10], 3))).toEqual([10, 12]);
  });

  it('is what an orphan runs too, when the listing holds pid 1', () => {
    const rows = [row(1, 0, 'init'), row(10, 1), row(11, 10)];
    const { endable } = processOwnership(rows, { listed: background(1, 3), dashPid: DASH });
    expect(sorted(endable([10], 3))).toEqual([10, 11]);
    expect(sorted(endable([1], 3))).toEqual([]);
  });

  it("is a Bash call with pnpm's scripts, each in a process group of its own, on a real machine's lines", () => {
    const rows = parsePs(
      [
        '26887     1 Ss   100 Tue Dec 22 01:00:00 2026 claude bg-pty-host --bg-pty-host /tmp/a.sock',
        '26905 26887 Ss+  100 Tue Dec 22 01:00:00 2026 claude bg-spare --bg-spare /tmp/a.claim.sock',
        '27089 26905 S+   100 Tue Dec 22 01:00:00 2026 caffeinate',
        '94475 26905 Ss   100 Tue Dec 22 01:00:00 2026 /bin/zsh -c source x.sh',
        '24811 94475 S    100 Tue Dec 22 01:00:00 2026 pnpm typecheck',
        '24833 24811 S    100 Tue Dec 22 01:00:00 2026 sh -c trap',
        '24971 24833 S    100 Tue Dec 22 01:00:00 2026 sh -c trap',
        '27329 24971 R    100 Tue Dec 22 01:00:00 2026 node tsc',
        '90044 24811 Ss+  100 Tue Dec 22 01:00:00 2026 claude attach dcbf4608',
      ].join('\n'),
    );
    const { endable } = processOwnership(rows, { listed: background(26905), dashPid: DASH });
    expect(endable([94475], 26905)).toEqual(new Set([94475, 24811, 24833, 24971, 27329]));
  });
});

describe('what runs on its own', () => {
  const tagged = (taskOf: Record<number, string>, ...hidden: number[]) => ({
    taskOf: new Map(Object.entries(taskOf).map(([pid, task]) => [Number(pid), task])),
    hidden: new Set(hidden),
  });
  const detached = (rows: Row[], tags: ReturnType<typeof tagged>, listed: number[] = []) =>
    Object.fromEntries(
      [
        ...processOwnership(rows, { listed: background(3, ...listed), dashPid: DASH }).detached(
          tags,
        ),
      ].map(([task, { tops, pids }]) => [task, { tops, pids: sorted(pids) }]),
    );

  it("is the task's whose tag it carries, with what is under it that shows none", () => {
    const rows = [...session(), row(40, 1, 'python x.py'), row(41, 40, '/bin/sleep 9'), row(50, 1)];
    expect(detached(rows, tagged({ 40: 'a' }, 41))).toEqual({ a: { tops: [40], pids: [40, 41] } });
  });

  it("is nothing under a session, whatever its tag: that is the session's", () => {
    const rows = session(row(10, 3, 'node x.js'), row(11, 10));
    expect(detached(rows, tagged({ 10: 'b', 11: 'b' }))).toEqual({});
    expect(
      sorted(processOwnership(rows, { listed: background(3), dashPid: DASH }).unplaced()),
    ).toEqual([]);
  });

  it("is nothing of Claude Code's own, nor under it, where a supervisor carries a tag from its start", () => {
    const rows = [
      row(1, 0, 'launchd'),
      row(30, 1, SUPERVISOR),
      row(31, 30, HOST),
      row(32, 31, SESSION),
      row(33, 32, 'node x.js'),
      row(40, 1, 'claude -p x'),
    ];
    const tags = tagged({ 30: 'a', 31: 'a', 32: 'a', 33: 'a', 40: 'a' });
    expect(detached(rows, tags, [40])).toEqual({});
  });

  it('stops at a session that hangs under it', () => {
    const rows = [row(40, 1, 'node x.js'), row(41, 40, SUPERVISOR), row(42, 41), row(43, 40)];
    expect(detached(rows, tagged({ 40: 'a', 42: 'a' }))).toEqual({
      a: { tops: [40], pids: [40, 43] },
    });
  });

  it('holds a session that runs in a terminal under it, neither one the supervisor runs there nor what is under that', () => {
    const rows = [
      ...[row(40, 1, 'tmux'), leader(41, 40, 'zsh'), row(42, 41, 'claude'), row(43, 42)],
      ...[row(50, 1, 'electron .'), leader(51, 50, SUPERVISOR), row(52, 51, HOST)],
      ...[row(53, 52, SESSION), row(54, 53, 'zsh'), row(55, 54, 'claude')],
    ];
    const inTerminal = [42, 55].map((pid) => ({ pid, background: false, running: true }));
    const { holdsSession } = processOwnership(rows, {
      listed: [...background(53), ...inTerminal],
      dashPid: DASH,
    });
    expect([40, 41, 43, 50].map(holdsSession)).toEqual([true, true, false, false]);
  });

  it('is nothing that is Dash, runs under it, or that Dash runs under', () => {
    const rows = [row(40, 1, 'pnpm dev'), row(DASH, 40, 'electron .'), row(901, DASH, 'zsh')];
    expect(detached(rows, tagged({ 40: 'a', [DASH]: 'a', 901: 'a' }))).toEqual({});
  });

  it('is one with the tagged process it hangs under, also of another task', () => {
    const rows = [row(40, 1), row(41, 40), row(42, 41), row(50, 1)];
    expect(detached(rows, tagged({ 40: 'a', 42: 'b', 50: 'a' }))).toEqual({
      a: { tops: [40, 50], pids: [40, 41, 42, 50] },
    });
  });

  it('starts at the shells above it whose environment is hidden, and at no process that shows one', () => {
    const rows = [row(39, 1), row(40, 39, 'sh run.sh'), row(41, 40, 'sh'), row(42, 41, 'node x')];
    expect(detached(rows, tagged({ 42: 'a' }, 40, 41))).toEqual({
      a: { tops: [40], pids: [40, 41, 42] },
    });
  });

  it('counts to no figure and to nothing that ends with the session', () => {
    const rows = [...session(row(10, 3)), row(40, 1)];
    const ownership = processOwnership(rows, { listed: background(3), dashPid: DASH });
    expect(ownership.detached(tagged({ 40: 'a' })).get('a')?.tops).toEqual([40]);
    expect(ownership.task(3).tops).toEqual([10]);
    expect(sorted(ownership.endable(ownership.task(3).tops, 3))).toEqual([10]);
  });
});

describe('on Windows, as recorded on windows-latest', () => {
  const EXE = 'C:\\Users\\me\\.local\\bin\\claude.exe';
  /** Two sessions of one supervisor; `A` has started a shell and, below it, what `under` names. */
  const tree = (...under: Row[]) => [
    row(1476, 0, `${EXE} daemon run --origin transient`),
    row(9636, 1476, `${EXE} --bg-pty-host \\\\.\\pipe\\cc-pty-a 200 50 -- ${EXE} --session-id a`),
    row(7456, 9636, '\\\\?\\C:\\Windows\\system32\\conhost.exe --headless --width 200'),
    row(8960, 9636, `${EXE} --session-id a --name p`),
    row(8556, 8960, '"C:\\Program Files\\Git\\bin\\bash.exe" -c "x"'),
    row(9492, 8556, 'node.exe serve.cjs bg'),
    row(9992, 1476, `${EXE} --bg-pty-host \\\\.\\pipe\\cc-pty-b 200 50 -- ${EXE} --resume b`),
    row(8916, 9992, `${EXE} --resume "C:\\me\\b.jsonl"`),
    row(5780, 8916, 'node.exe b.js'),
    ...under,
  ];
  const A = 8960;
  const of = (rows: Row[], ...listed: number[]) =>
    processOwnership(rows, { listed: background(...listed), dashPid: DASH });

  it('ends what a session started, though nothing there leads a kernel session', () => {
    expect(sorted(of(tree(), A, 8916).endable([8556], A))).toEqual([8556, 9492]);
  });

  it.each([
    ['listed', [A, 8916]],
    ['not listed', [A]],
  ])('ends none of Claude Code’s own under it, another session %s', (_, listed) => {
    // A `claude attach` in a dev Dash of A's started the supervisor, which hangs under it since.
    const rows = tree(row(9500, 9492, `${EXE} attach b`)).map((r) =>
      r.pid === 1476 ? { ...r, ppid: 9500 } : r,
    );
    expect(sorted(of(rows, ...listed).endable([8556], A))).toEqual([8556, 9492, 9500]);
  });

  it('ends no session a pty host started, by name or by listing unknown, with what is under it', () => {
    const { endable, leftApart, unplaced } = of(tree(), A);
    expect(sorted(endable([8916], A))).toEqual([]);
    expect(sorted(endable([5780], A))).toEqual([]);
    expect(sorted(leftApart(new Set(), [8916]))).toEqual([]);
    expect(sorted(unplaced())).toEqual([]);
  });
});

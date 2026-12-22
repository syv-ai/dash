import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import {
  FOOTPRINT_PERL,
  SYSTEM_PERL,
  footprintOrRss,
  parseFootprints,
  isClaudeCommand,
  parsePs,
  parsePsStarts,
  rssBytes,
  subtreeBytes,
  sessionDescendants,
  stopTargets,
  subtreePids,
  survivors,
  taskProcesses,
  type ProcRow,
  type StartedProc,
} from '../processTree';
import { expectLinear } from '@main/utils/__tests__/helpers/linearTime';

describe('parsePs', () => {
  it('reads pid, ppid and rss, skipping lines that are not three integers', () => {
    const out = [
      '    1     0  1200',
      '  42     1 3000',
      '',
      'garbage line',
      '  7  1  x',
      ' 0 0 5',
    ].join('\n');
    expect(parsePs(out)).toEqual([
      { pid: 1, ppid: 0, rssKb: 1200 },
      { pid: 42, ppid: 1, rssKb: 3000 },
    ]);
  });

  it("reads macOS's age in its three forms, and the rest of a line as the command", () => {
    const out = [
      '  9  1  2048    01:52 /Applications/Dash Helper (GPU).app/x --type=gpu  ',
      ' 10  1  1024 14:29:27 node -e "a  b"',
      ' 11  1    64 08-14:10:50 /sbin/launchd',
      '  8  1  10',
    ].join('\n');
    expect(parsePs(out)).toEqual([
      {
        pid: 9,
        ppid: 1,
        rssKb: 2048,
        elapsedSec: 112,
        command: '/Applications/Dash Helper (GPU).app/x --type=gpu',
      },
      { pid: 10, ppid: 1, rssKb: 1024, elapsedSec: 52_167, command: 'node -e "a  b"' },
      { pid: 11, ppid: 1, rssKb: 64, elapsedSec: 742_250, command: '/sbin/launchd' },
      { pid: 8, ppid: 1, rssKb: 10 },
    ]);
  });

  it("reads procps's lines", () => {
    const out = [
      '      1       0 11904  3-02:11:09 /sbin/init splash',
      '      2       0     0  3-02:11:09 [kthreadd]',
      ' 184213    2411 91500       00:07 /usr/bin/node /srv/my app/server.js',
    ].join('\n');
    expect(parsePs(out)).toEqual([
      { pid: 1, ppid: 0, rssKb: 11904, elapsedSec: 267_069, command: '/sbin/init splash' },
      { pid: 2, ppid: 0, rssKb: 0, elapsedSec: 267_069, command: '[kthreadd]' },
      {
        pid: 184213,
        ppid: 2411,
        rssKb: 91500,
        elapsedSec: 7,
        command: '/usr/bin/node /srv/my app/server.js',
      },
    ]);
  });

  it('reads a command with a long run of spaces in linear time', () => {
    expectLinear(
      (n) => `1 2 3 01:00 a${' '.repeat(n)}b\rc`,
      (out) => parsePs(out),
    );
  });
});

// 1 (launchd)
// ├─ 100 Dash main ─┬─ 101 renderer ── 110 pty shell ── 111 dev server
// │                 └─ 102 GPU
// └─ 200 claude (task a) ─┬─ 201 MCP server
//                         └─ 202 shell ── 203 subagent tool
//    300 claude (task b), no children
const rows: ProcRow[] = [
  { pid: 1, ppid: 0, rssKb: 10 },
  { pid: 100, ppid: 1, rssKb: 100 },
  { pid: 101, ppid: 100, rssKb: 50 },
  { pid: 102, ppid: 100, rssKb: 20 },
  { pid: 110, ppid: 101, rssKb: 5 },
  { pid: 111, ppid: 110, rssKb: 7 },
  { pid: 200, ppid: 1, rssKb: 400 },
  { pid: 201, ppid: 200, rssKb: 30 },
  { pid: 202, ppid: 200, rssKb: 3 },
  { pid: 203, ppid: 202, rssKb: 9 },
  { pid: 300, ppid: 1, rssKb: 250 },
];
const KB = 1024;

const rss = rssBytes(rows);

describe('parsePsStarts', () => {
  it('reads each start time once, as UTC, with the parent and the command', () => {
    const out = [
      '    1     0 Sun Dec 13 13:47:02 2026     /sbin/launchd',
      '  313     1 Tue Dec  1 03:28:25 2026     node -e "a  b"  ',
      ' 2411     1 Tue Dec  1 03:28:25 2026 [kthreadd]',
      '    7     1 garbage',
      '',
    ].join('\n');
    expect(parsePsStarts(out)).toEqual([
      { pid: 1, ppid: 0, startedAt: Date.UTC(2026, 11, 13, 13, 47, 2), command: '/sbin/launchd' },
      { pid: 313, ppid: 1, startedAt: Date.UTC(2026, 11, 1, 3, 28, 25), command: 'node -e "a  b"' },
      { pid: 2411, ppid: 1, startedAt: Date.UTC(2026, 11, 1, 3, 28, 25), command: '[kthreadd]' },
    ]);
  });
});

describe('isClaudeCommand', () => {
  it.each([
    'claude',
    'claude bg-spare --bg-spare /tmp/cc-daemon-501/920ed229/spare/12.claim.sock',
    '/Users/me/.local/bin/claude --resume x',
    '/Users/Jo Smith/.local/bin/claude --resume x',
    '/Users/me/.local/share/claude/versions/2.1.353 --bg-spare /tmp/x',
    '/Users/me/.local/share/claude/versions/bundles/2.1@b8/claude.app/Contents/MacOS/claude --resume x',
    'node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js --resume x',
  ])('takes %s for Claude Code', (command) => {
    expect(isClaudeCommand(command)).toBe(true);
  });

  it.each([
    undefined,
    '',
    'vim claude',
    '/usr/bin/vim /Users/me/claude',
    '/bin/zsh -c /Users/me/.local/bin/claude',
    'claudette',
    '/Users/me/claude/build.sh',
    'node server.js',
  ])('and not %s', (command) => {
    expect(isClaudeCommand(command)).toBe(false);
  });

  it('reads a long command line in linear time', () => {
    expectLinear((n) => `/${'a/ b'.repeat(n)}`, isClaudeCommand);
  });
});

describe('parseFootprints', () => {
  it('reads pid and bytes, skipping anything else', () => {
    const out = ['42 470369336', '7 6619136', '', 'Argument "x" isn\'t numeric', '9 x'].join('\n');
    expect(parseFootprints(out)).toEqual(
      new Map([
        [42, 470369336],
        [7, 6619136],
      ]),
    );
  });
});

describe('FOOTPRINT_PERL', () => {
  it.runIf(process.platform === 'darwin')('reads this process and skips a pid that is gone', () => {
    const out = execFileSync(SYSTEM_PERL, ['-e', FOOTPRINT_PERL, String(process.pid), '999999']);
    const got = parseFootprints(String(out));
    expect([...got.keys()]).toEqual([process.pid]);
    // A live Node process holds at least a few MB and nowhere near its virtual size.
    expect(got.get(process.pid)).toBeGreaterThan(4 * 1024 * 1024);
    expect(got.get(process.pid)).toBeLessThan(process.memoryUsage().rss * 4);
  });
});

describe('footprintOrRss', () => {
  it('takes the footprint where it was read and RSS for the rest', () => {
    const got = footprintOrRss(rows, new Map([[200, 123]]));
    expect(got.get(200)).toBe(123);
    expect(got.get(201)).toBe(30 * KB);
  });
});

describe('subtreePids', () => {
  it('collects the roots and every descendant once', () => {
    expect([...subtreePids(rows, [200, 202, 300])].sort((a, b) => a - b)).toEqual([
      200, 201, 202, 203, 300,
    ]);
  });

  it('keeps a root missing from the listing', () => {
    expect([...subtreePids(rows, [999])]).toEqual([999]);
  });
});

describe('subtreeBytes', () => {
  it('sums each root with every descendant, in bytes', () => {
    const got = subtreeBytes(
      rows,
      [
        { key: 'a', pid: 200 },
        { key: 'b', pid: 300 },
        { key: 'dash', pid: 100 },
      ],
      rss,
    );
    expect(got.get('a')).toBe((400 + 30 + 3 + 9) * KB);
    expect(got.get('b')).toBe(250 * KB);
    expect(got.get('dash')).toBe((100 + 50 + 20 + 5 + 7) * KB);
  });

  it('counts a process once: an earlier, narrower root keeps its subtree', () => {
    // A task session that happens to live under Dash's main process.
    const got = subtreeBytes(
      rows,
      [
        { key: 'shell', pid: 110 },
        { key: 'dash', pid: 100 },
      ],
      rss,
    );
    expect(got.get('shell')).toBe((5 + 7) * KB);
    expect(got.get('dash')).toBe((100 + 50 + 20) * KB);
  });

  it('counts each process at the given bytes, 0 where it has none', () => {
    const got = subtreeBytes(
      rows,
      [{ key: 'a', pid: 200 }],
      new Map([
        [201, 5],
        [203, 7],
      ]),
    );
    expect(got.get('a')).toBe(12);
  });

  it('gives 0 to a root that has exited', () => {
    expect(subtreeBytes(rows, [{ key: 'gone', pid: 999 }], rss).get('gone')).toBe(0);
  });

  it('counts a root missing from the listing at its own bytes (Windows: no ps)', () => {
    const got = subtreeBytes(
      [],
      [
        { key: 'dash', pid: 10 },
        { key: 'dash', pid: 11 },
        { key: 'dash', pid: 10 },
      ],
      new Map([
        [10, 100],
        [11, 50],
      ]),
    );
    expect(got.get('dash')).toBe(150);
  });

  it('adds roots that share a key (a task with more than one process)', () => {
    const got = subtreeBytes(
      rows,
      [
        { key: 'a', pid: 201 },
        { key: 'a', pid: 300 },
      ],
      rss,
    );
    expect(got.get('a')).toBe((30 + 250) * KB);
  });

  it('survives a cycle and a self-parented row', () => {
    const odd: ProcRow[] = [
      { pid: 5, ppid: 6, rssKb: 1 },
      { pid: 6, ppid: 5, rssKb: 2 },
      { pid: 7, ppid: 7, rssKb: 4 },
    ];
    expect(subtreeBytes(odd, [{ key: 'x', pid: 5 }], rssBytes(odd)).get('x')).toBe(3 * KB);
    expect(subtreeBytes(odd, [{ key: 'y', pid: 7 }], rssBytes(odd)).get('y')).toBe(4 * KB);
  });
});

describe('taskProcesses', () => {
  // 500 session ─┬─ 510 zsh ── 511 sh ── 512 electron ─┬─ 513 renderer
  //              │                                     └─ 514 GPU
  //              ├─ 520 MCP server
  //              ├─ 530 zsh ─┬─ 531 vite
  //              │           └─ 532 tsc
  //              └─ 540 zsh, nothing under it
  const row = (pid: number, ppid: number, command: string, elapsedSec = 1): ProcRow => ({
    pid,
    ppid,
    rssKb: 0,
    command,
    elapsedSec,
  });
  const WRAPPER = "/bin/zsh -c source /snapshots/x.sh && eval 'pnpm dev # langserver'";
  const tree = [
    row(500, 1, 'claude'),
    row(510, 500, WRAPPER, 133_200),
    row(511, 510, 'sh -c electron .', 133_199),
    row(512, 511, 'electron .', 133_198),
    row(513, 512, 'electron --type=renderer'),
    row(514, 512, 'electron --type=gpu'),
    row(520, 500, 'node mcp.js', 60),
    row(530, 500, "/bin/zsh -c 'vite & tsc -w'", 30),
    row(531, 530, 'node vite'),
    row(532, 530, 'node tsc -w'),
    row(540, 500, '-zsh', 5),
  ];
  const bytes = new Map([
    [500, 9_000],
    [510, 1],
    [511, 1],
    [512, 100],
    [513, 700],
    [514, 50],
    [520, 300],
    [530, 2],
    [531, 200],
    [532, 201],
    [540, 3],
  ]);

  it('sums each direct child with everything under it, heaviest first, without the session itself', () => {
    expect(taskProcesses(tree, 500, bytes)).toEqual([
      // Named past the lone shells, but the pid and age of what the session started.
      {
        pid: 510,
        command: 'electron .',
        ageSec: 133_200,
        memoryBytes: 852,
        processCount: 5,
        leftRunning: false,
      },
      // Of two things under one shell, the heavier.
      {
        pid: 530,
        command: 'node tsc -w',
        ageSec: 30,
        memoryBytes: 403,
        processCount: 3,
        leftRunning: false,
      },
      {
        pid: 520,
        command: 'node mcp.js',
        ageSec: 60,
        memoryBytes: 300,
        processCount: 1,
        leftRunning: false,
      },
      { pid: 540, command: '-zsh', ageSec: 5, memoryBytes: 3, processCount: 1, leftRunning: false },
    ]);
  });

  it('cuts a long command', () => {
    const long = tree.map((r) => (r.pid === 512 ? { ...r, command: 'x'.repeat(500) } : r));
    const got = taskProcesses(long, 500, bytes);
    expect(got[0]!.command).toBe('x'.repeat(200));
  });

  it("names a pipeline by its heaviest branch, not by Claude Code's long shell setup", () => {
    const setup = `/bin/zsh -c source /snapshots/x.sh && export PATH=${'/a/bin:'.repeat(40)}`;
    expect(setup.length).toBeGreaterThan(200);
    const pipeline = [
      row(600, 1, 'claude'),
      row(610, 600, setup),
      row(611, 610, 'head -30'),
      row(612, 610, setup),
      row(613, 612, 'node pnpm exec vitest run'),
      row(614, 613, 'node vitest worker'),
      row(615, 610, 'grep -v ok'),
    ];
    // The weight sits below the branch's own shell and program.
    const weights = new Map([
      [611, 20],
      [612, 1],
      [613, 10],
      [614, 500],
      [615, 30],
    ]);
    expect(taskProcesses(pipeline, 600, weights)).toMatchObject([
      { pid: 610, command: 'node pnpm exec vitest run', memoryBytes: 561, processCount: 6 },
    ]);
  });

  it('masks the secrets of a command, one the cut would split too', () => {
    const named = (command: string) =>
      taskProcesses([row(700, 1, 'claude'), row(701, 700, command)], 700, new Map())[0]!.command;
    expect(named('npx x --api-key sk-123')).toBe('npx x --api-key ***');
    expect(
      named(`psql ${'x'.repeat(170)} postgres://me:hunter2${'y'.repeat(40)}@db/app`),
    ).not.toMatch(/me|hunter2/);
    // A long secret masked away brings the scan's own end into view.
    expect(
      named(`x --token ${'t'.repeat(4_000)} postgres://me:hunter2${'y'.repeat(200)}@db/app`),
    ).toBe('x --token ***');
  });

  it('names a process with a huge argument quickly', () => {
    const huge = `x ?${'key'.repeat(300_000)}`;
    const started = performance.now();
    taskProcesses([row(700, 1, 'claude'), row(701, 700, huge)], 700, new Map());
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('is empty for a session that started nothing or has exited', () => {
    expect(taskProcesses(tree, 520, bytes)).toEqual([]);
    expect(taskProcesses(tree, 999, bytes)).toEqual([]);
  });
});

describe('ending what a session started', () => {
  // 800 session ─┬─ 810 zsh ─┬─ 811 electron ── 812 renderer
  //              │           └─ 813 tee
  //              └─ 820 MCP server
  // 900 another program ── 901 Dash
  const row = (pid: number, ppid: number, startedAt = 100_000): StartedProc => ({
    pid,
    ppid,
    startedAt,
    command: `run ${pid}`,
  });
  const listing = [
    row(1, 0),
    row(800, 1),
    row(810, 800),
    row(811, 810),
    row(812, 811),
    row(813, 810),
    row(820, 800),
    row(900, 1),
    row(901, 900),
  ];
  const DASH = 901;
  const targetsOf = (pid: number, dashPid = DASH) => {
    const targets = stopTargets(listing, 800, pid, dashPid);
    return typeof targets === 'string' ? targets : targets.map((r) => r.pid);
  };
  /** Every process comes before its parent. */
  const expectChildrenFirst = (found: StartedProc[]) => {
    const at = new Map(found.map((r, i) => [r.pid, i]));
    for (const r of found) expect(at.get(r.ppid) ?? Infinity).toBeGreaterThan(at.get(r.pid)!);
  };

  it('stops a direct child with everything under it, each process before its parent', () => {
    const targets = stopTargets(listing, 800, 810, DASH) as StartedProc[];
    expect(new Set(targets.map((r) => r.pid))).toEqual(new Set([810, 811, 812, 813]));
    expectChildrenFirst(targets);
  });

  it.each([
    ['a grandchild', 811, 'not-the-sessions'],
    ['the session itself', 800, 'not-the-sessions'],
    ['a process outside the session', 900, 'not-the-sessions'],
    ['a pid that is gone', 999, 'gone'],
  ])('refuses %s', (_what, pid, why) => {
    expect(targetsOf(pid)).toBe(why);
  });

  it('refuses a process Dash runs under, and Dash itself', () => {
    expect(targetsOf(810, 811)).toBe('runs-dash');
    expect(targetsOf(820, 820)).toBe('runs-dash');
    expect(targetsOf(820, 811)).toEqual([820]);
  });

  it('reads everything under a session, without the session', () => {
    const started = sessionDescendants(listing, 800, DASH);
    expect(new Set(started.map((r) => r.pid))).toEqual(new Set([810, 811, 812, 813, 820]));
    expectChildrenFirst(started);
    expect(sessionDescendants(listing, 999, DASH)).toEqual([]);
  });

  it('leaves out what a Dash in the session runs under, beside and above', () => {
    expect(sessionDescendants(listing, 800, 811).map((r) => r.pid)).toEqual([820]);
  });

  it('keeps what a session under Dash started', () => {
    expect(sessionDescendants(listing, 811, 800).map((r) => r.pid)).toEqual([812]);
  });

  it.each([
    ['gone', [], []],
    ['still running, its parent gone', [row(811, 1)], [811]],
    ['running with a rewritten command', [{ ...row(811, 1), command: 'renamed' }], [811]],
    ['its start read a second off', [row(811, 1, 101_000)], [811]],
    ['its pid taken by a later process', [row(811, 1, 103_000)], []],
    ['running with something it started since', [row(811, 1), row(850, 811, 200_000)], [850, 811]],
    ['running with a Dash it started since', [row(811, 1), row(DASH, 811, 200_000)], []],
  ])('counts as a survivor or not: %s', (_what, after, expected) => {
    const left = survivors([row(811, 810)], [row(900, 1), ...after], DASH);
    expect(left.map((r) => r.pid)).toEqual(expected);
  });
});

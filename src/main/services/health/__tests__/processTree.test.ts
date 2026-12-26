import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import {
  FOOTPRINT_PERL,
  SYSTEM_PERL,
  childrenFirst,
  footprintOrRss,
  parseFootprints,
  parsePs,
  stillRunning,
  subtreePids,
  taskProcesses,
  type ProcRow,
} from '../processTree';
import { processOwnership } from '../taskOwnership';
import { background } from './helpers/restartTree';
import { expectLinear } from '@main/utils/__tests__/helpers/linearTime';

describe('parsePs', () => {
  const at = Date.UTC(2026, 11, 1, 3, 28, 25);

  it("reads macOS's lines, start times as UTC", () => {
    const out = [
      '    1     0 Ss    11904 Sun Dec 13 13:47:02 2026     /sbin/launchd',
      '  313     1 S+     2048 Tue Dec  1 03:28:25 2026     node -e "a  b"  ',
      '  314     1 R        64 Tue Dec  1 03:28:25 2026     /Applications/Dash Helper (GPU).app/x',
      '  315     1 S         0 Tue Dec  1 03:28:25 2026',
      '    7     1 S         0 garbage',
      '    8     1  2048 Tue Dec  1 03:28:25 2026     no state',
      '',
    ].join('\n');
    expect(parsePs(out)).toEqual([
      {
        pid: 1,
        ppid: 0,
        rssKb: 11904,
        startedAt: Date.UTC(2026, 11, 13, 13, 47, 2),
        leadsSession: true,
        command: '/sbin/launchd',
      },
      {
        pid: 313,
        ppid: 1,
        rssKb: 2048,
        startedAt: at,
        leadsSession: false,
        command: 'node -e "a  b"',
      },
      {
        pid: 314,
        ppid: 1,
        rssKb: 64,
        startedAt: at,
        leadsSession: false,
        command: '/Applications/Dash Helper (GPU).app/x',
      },
      { pid: 315, ppid: 1, rssKb: 0, startedAt: at, leadsSession: false, command: '' },
    ]);
  });

  it("reads procps's lines", () => {
    const out = [
      '      2       0 I<       0 Tue Dec  1 03:28:25 2026 [kworker/0:0H]',
      ' 184213    2411 Sl+  91500 Tue Dec  1 03:28:25 2026 /usr/bin/node /srv/my app/server.js',
    ].join('\n');
    expect(parsePs(out)).toEqual([
      { pid: 2, ppid: 0, rssKb: 0, startedAt: at, leadsSession: false, command: '[kworker/0:0H]' },
      {
        pid: 184213,
        ppid: 2411,
        rssKb: 91500,
        startedAt: at,
        leadsSession: false,
        command: '/usr/bin/node /srv/my app/server.js',
      },
    ]);
  });

  it.each([
    ['Ss', true],
    ['Ss+', true],
    ['SNs', true],
    ['Ssl', true],
    ['S', false],
    ['S+', false],
    ['R', false],
    ['S<', false],
    ['Sl', false],
  ])('reads from the state %s whether it leads a session: %s', (stat, leadsSession) => {
    expect(parsePs(`7 1 ${stat} 0 Tue Dec  1 03:28:25 2026 sh`)).toMatchObject([{ leadsSession }]);
  });

  it.each([
    ['', {}],
    ['7 ', { pgid: 7 }],
    ['7 6 ', { pgid: 7, sid: 6 }],
  ])('reads the process group and the kernel session where they stand: "%s"', (ids, read) => {
    const [row] = parsePs(`7 1 ${ids}Ss 5 Tue Dec  1 03:28:25 2026 sh`);
    expect(row).toEqual({
      pid: 7,
      ppid: 1,
      ...read,
      rssKb: 5,
      startedAt: Date.UTC(2026, 11, 1, 3, 28, 25),
      leadsSession: true,
      command: 'sh',
    });
  });

  it('reads a command that holds a Unicode line separator', () => {
    const line = (pid: number, command: string) =>
      `${pid} 1 S 0 Tue Dec  1 03:28:25 2026 ${command}`;
    const out = [line(7, 'node -e a\u2028b'), line(8, 'node -e a\u2029b')].join('\n');
    expect(parsePs(out).map((r) => [r.pid, r.command])).toEqual([
      [7, 'node -e a\u2028b'],
      [8, 'node -e a\u2029b'],
    ]);
  });

  it('leaves out a zombie, which has ended', () => {
    const out = [
      ' 10 1 Z 0 Tue Dec  1 03:28:25 2026 (node)',
      ' 11 1 Zs 0 Tue Dec  1 03:28:25 2026 [sh] <defunct>',
      ' 12 1 S 0 Tue Dec  1 03:28:25 2026 sh',
    ].join('\n');
    expect(parsePs(out).map((r) => r.pid)).toEqual([12]);
  });

  it('reads a command with a long run of spaces in linear time', () => {
    expectLinear(
      (n) => `1 2 S 3 Tue Dec  1 03:28:25 2026 a${' '.repeat(n)}b\rc`,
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
const rows = [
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
].map((r): ProcRow => ({ ...r, startedAt: 0, leadsSession: false, command: '' }));
const KB = 1024;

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

describe('taskProcesses', () => {
  // 500 session ─┬─ 510 zsh ── 511 sh ── 512 electron ─┬─ 513 renderer
  //              │                                     └─ 514 GPU
  //              ├─ 520 MCP server
  //              ├─ 530 zsh ─┬─ 531 vite
  //              │           └─ 532 tsc
  //              └─ 540 zsh, nothing under it
  const now = 1_000_000_000;
  const row = (pid: number, ppid: number, command: string, ageSec = 1): ProcRow => ({
    pid,
    ppid,
    rssKb: 0,
    command,
    startedAt: now - ageSec * 1000,
    leadsSession: false,
  });
  const listed = (
    processes: readonly ProcRow[],
    sessionPid: number,
    bytesByPid: ReadonlyMap<number, number>,
  ) => {
    const facts = { listed: background(sessionPid), dashPid: 1 };
    const owned = processOwnership(processes, facts).task(sessionPid);
    return taskProcesses(processes, { owned }, bytesByPid, {
      now,
      flag: true,
      portsByPid: new Map(),
      endCountOf: () => 1,
    });
  };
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
    expect(listed(tree, 500, bytes)).toEqual([
      // Named past the lone shells, but the pid and age of what the session started.
      {
        pid: 510,
        startedAt: now - 133_200 * 1000,
        command: 'electron .',
        program: { name: 'electron', isApp: false },
        ageSec: 133_200,
        memoryBytes: 852,
        processCount: 5,
        ports: [],
        endCount: 1,
        detached: false,
        leftRunning: false,
      },
      // Of two things under one shell, the heavier.
      {
        pid: 530,
        startedAt: now - 30 * 1000,
        command: 'node tsc -w',
        program: { name: 'node', isApp: false },
        ageSec: 30,
        memoryBytes: 403,
        processCount: 3,
        ports: [],
        endCount: 1,
        detached: false,
        leftRunning: false,
      },
      {
        pid: 520,
        startedAt: now - 60 * 1000,
        command: 'node mcp.js',
        program: { name: 'node', isApp: false },
        ageSec: 60,
        memoryBytes: 300,
        processCount: 1,
        ports: [],
        endCount: 1,
        detached: false,
        leftRunning: false,
      },
      {
        pid: 540,
        startedAt: now - 5_000,
        command: '-zsh',
        program: { name: '-zsh', isApp: false },
        ageSec: 5,
        memoryBytes: 3,
        processCount: 1,
        ports: [],
        endCount: 1,
        detached: false,
        leftRunning: false,
      },
    ]);
  });

  it('cuts a long command', () => {
    const long = tree.map((r) => (r.pid === 512 ? { ...r, command: 'x'.repeat(500) } : r));
    const got = listed(long, 500, bytes);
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
    expect(listed(pipeline, 600, weights)).toMatchObject([
      { pid: 610, command: 'node pnpm exec vitest run', memoryBytes: 561, processCount: 6 },
    ]);
  });

  it("names what runs under the shell Claude Code's grep function leaves titled `_`", () => {
    const piped = [row(600, 1, 'claude'), row(610, 600, '_  '), row(611, 610, 'ugrep -m1 ready')];
    expect(listed(piped, 600, new Map())).toMatchObject([
      { pid: 610, command: 'ugrep -m1 ready', program: { name: 'ugrep' } },
    ]);
  });

  it('masks the secrets of a command, one the cut would split too', () => {
    const named = (command: string) =>
      listed([row(700, 1, 'claude'), row(701, 700, command)], 700, new Map())[0]!.command;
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
    listed([row(700, 1, 'claude'), row(701, 700, huge)], 700, new Map());
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('lists only what the task owns: another session under it is neither listed nor counted', () => {
    const nested = [...tree, row(515, 512, 'claude -p x'), row(516, 515, 'node b.js')];
    const facts = { listed: background(500, 515), dashPid: 1 };
    const heavy = new Map([...bytes, [515, 5_000], [516, 5_000]]);
    const got = taskProcesses(nested, { owned: processOwnership(nested, facts).task(500) }, heavy, {
      now,
      flag: true,
      portsByPid: new Map(),
      endCountOf: () => 1,
    });
    expect(got[0]).toMatchObject({ pid: 510, memoryBytes: 852, processCount: 5 });
  });

  it('is empty for a session that started nothing or has exited', () => {
    expect(listed([row(500, 1, 'claude')], 500, bytes)).toEqual([]);
    expect(listed(tree, 999, bytes)).toEqual([]);
  });
});

describe('ending processes', () => {
  // 810 zsh ─┬─ 811 electron ── 812 renderer
  //          └─ 813 tee
  const row = (pid: number, ppid: number, startedAt = 100_000): ProcRow => ({
    pid,
    ppid,
    rssKb: 0,
    startedAt,
    leadsSession: false,
    command: `run ${pid}`,
  });
  const listing = [row(810, 800), row(811, 810), row(812, 811), row(813, 810), row(820, 800)];

  it.each([[[810, 811, 812, 813, 820]], [[820, 813, 812, 811, 810]], [[812, 811]]])(
    'signals each of %j before its parent, and nothing else',
    (pids) => {
      const order = childrenFirst(listing, new Set(pids));
      expect(new Set(order.map((r) => r.pid))).toEqual(new Set(pids));
      const at = new Map(order.map((r, i) => [r.pid, i]));
      for (const r of order) expect(at.get(r.ppid) ?? Infinity).toBeGreaterThan(at.get(r.pid)!);
    },
  );

  it.each([
    ['gone', [], []],
    ['still running, its parent gone', [row(811, 1)], [811]],
    ['running with a rewritten command', [{ ...row(811, 1), command: 'renamed' }], [811]],
    ['its start read a second off', [row(811, 1, 101_000)], [811]],
    ['its pid taken by a later process', [row(811, 1, 103_000)], []],
  ])('knows a process by its pid and start time: %s', (_what, after, expected) => {
    const left = stillRunning([row(811, 810)], [row(900, 1), ...after]);
    expect(left.map((r) => r.pid)).toEqual(expected);
  });
});

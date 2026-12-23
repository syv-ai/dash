import { execFileSync } from 'child_process';
import { describe, expect, it } from 'vitest';
import {
  FOOTPRINT_PERL,
  SYSTEM_PERL,
  footprintOrRss,
  parseFootprints,
  parsePs,
  subtreePids,
  taskProcesses,
  type ProcRow,
} from '../processTree';
import { processOwnership } from '../taskOwnership';
import { background } from './helpers/restartTree';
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

  it('reads a command that holds a Unicode line separator', () => {
    const out = ['7 1 10 00:07 node -e a\u2028b', '8 7 10 00:07 node -e a\u2029b'].join('\n');
    expect(parsePs(out).map((r) => [r.pid, r.command])).toEqual([
      [7, 'node -e a\u2028b'],
      [8, 'node -e a\u2029b'],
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
  const row = (pid: number, ppid: number, command: string, elapsedSec = 1): ProcRow => ({
    pid,
    ppid,
    rssKb: 0,
    command,
    elapsedSec,
  });
  const listed = (
    processes: readonly ProcRow[],
    sessionPid: number,
    bytesByPid: ReadonlyMap<number, number>,
    limit: number,
  ) => {
    const facts = { listed: background(sessionPid) };
    const owned = processOwnership(processes, facts).task(sessionPid);
    return taskProcesses(processes, owned, bytesByPid, limit);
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
    expect(listed(tree, 500, bytes, 10)).toEqual([
      // Named past the lone shells, but the pid and age of what the session started.
      { pid: 510, command: 'electron .', ageSec: 133_200, memoryBytes: 852, processCount: 5 },
      // Of two things under one shell, the heavier.
      { pid: 530, command: 'node tsc -w', ageSec: 30, memoryBytes: 403, processCount: 3 },
      { pid: 520, command: 'node mcp.js', ageSec: 60, memoryBytes: 300, processCount: 1 },
      { pid: 540, command: '-zsh', ageSec: 5, memoryBytes: 3, processCount: 1 },
    ]);
  });

  it('keeps the heaviest up to the limit, and cuts a long command', () => {
    const long = tree.map((r) => (r.pid === 512 ? { ...r, command: 'x'.repeat(500) } : r));
    const got = listed(long, 500, bytes, 2);
    expect(got.map((p) => p.pid)).toEqual([510, 530]);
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
    expect(listed(pipeline, 600, weights, 5)).toMatchObject([
      { pid: 610, command: 'node pnpm exec vitest run', memoryBytes: 561, processCount: 6 },
    ]);
  });

  it('masks the secrets of a command, one the cut would split too', () => {
    const named = (command: string) =>
      listed([row(700, 1, 'claude'), row(701, 700, command)], 700, new Map(), 1)[0]!.command;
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
    listed([row(700, 1, 'claude'), row(701, 700, huge)], 700, new Map(), 1);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('lists only what the task owns: another session under it is neither listed nor counted', () => {
    const nested = [...tree, row(515, 512, 'claude -p x'), row(516, 515, 'node b.js')];
    const facts = { listed: background(500, 515) };
    const heavy = new Map([...bytes, [515, 5_000], [516, 5_000]]);
    const got = taskProcesses(nested, processOwnership(nested, facts).task(500), heavy, 1);
    expect(got).toMatchObject([{ pid: 510, memoryBytes: 852, processCount: 5 }]);
  });

  it('is empty for a session that started nothing or has exited', () => {
    expect(listed([row(500, 1, 'claude')], 500, bytes, 5)).toEqual([]);
    expect(listed(tree, 999, bytes, 5)).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import type { ProcRow } from '../host';
import {
  childrenFirst,
  orphanedSince,
  stillRunning,
  subtreePids,
  taskProcesses,
} from '../processTree';
import { processOwnership } from '../taskOwnership';
import { background } from './helpers/restartTree';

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
  it("names no Windows shell's thing after the window host beside it", () => {
    const rows = [
      row(500, 1, 'claude'),
      row(510, 500, 'cmd.exe /c x.cmd'),
      row(511, 510, '\\??\\C:\\Windows\\system32\\conhost.exe 0x4'),
      row(512, 510, 'node x.js'),
    ];
    const [shown] = listed(
      rows,
      500,
      new Map([
        [511, 9],
        [512, 1],
      ]),
    );
    expect(shown).toMatchObject({ command: 'node x.js', memoryBytes: 10, processCount: 3 });
  });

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

describe('orphanedSince on Windows', () => {
  const at = (pid: number, startedAt: number, more: Partial<ProcRow> = {}): ProcRow => ({
    pid,
    ppid: 0,
    rssKb: 0,
    startedAt,
    leadsSession: false,
    command: '',
    ...more,
  });
  const ended = [at(10, 5_000, { ppid: 9 })];

  it('is what names a process that ended as its parent, and started after it', () => {
    const late = at(20, 9_000, { orphanOf: 10 });
    const others = [
      at(21, 9_000, { orphanOf: 11 }),
      at(22, 1_000, { orphanOf: 10 }),
      at(23, 9_000),
    ];
    expect(orphanedSince(ended, ended, [late, ...others])).toEqual([late]);
  });

  it('is nothing that ran before', () => {
    const known = at(20, 9_000, { ppid: 10 });
    const now = at(20, 9_000, { orphanOf: 10 });
    expect(orphanedSince([...ended, known], ended, [now])).toEqual([]);
  });
});

it('takes a pid given again within the second for the same process only where starts are told inexactly', () => {
  const git = { pid: 7, ppid: 1, rssKb: 0, startedAt: 5_000, leadsSession: false, command: 'git' };
  const notepad = { ...git, startedAt: 5_900, command: 'notepad' };
  expect(stillRunning([git], [notepad])).toEqual([notepad]);
  expect(stillRunning([git], [{ ...notepad, isStartExact: true }])).toEqual([]);
  expect(stillRunning([git], [{ ...git, isStartExact: true }])).toHaveLength(1);
});

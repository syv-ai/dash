import { describe, expect, it } from 'vitest';
import type { ProcRow } from '../processTree';
import { buildSystemReport, sumMemory, withLeftRunning, type TaskDetached } from '../systemReport';
import { processOwnership } from '../taskOwnership';
import { background, RESTART_SESSIONS, restartTree } from './helpers/restartTree';

/** When the listings were read. */
const NOW = 10_000_000;

// 100 Dash ── 101 renderer
// 200 session a ── 201 zsh ── 202 dev app
// 300 session b
const rows = [
  { pid: 100, ppid: 1, rssKb: 0, command: 'Dash', startedAt: NOW - 900 * 1000 },
  { pid: 101, ppid: 100, rssKb: 0, command: 'Dash Helper', startedAt: NOW - 900 * 1000 },
  { pid: 200, ppid: 1, rssKb: 0, command: 'claude', startedAt: NOW - 800 * 1000 },
  { pid: 201, ppid: 200, rssKb: 0, command: '/bin/zsh -c dev', startedAt: NOW - 700 * 1000 },
  { pid: 202, ppid: 201, rssKb: 0, command: 'electron .', startedAt: NOW - 699 * 1000 },
  { pid: 300, ppid: 1, rssKb: 0, command: 'claude', startedAt: NOW - 10 * 1000 },
].map((r): ProcRow => ({ ...r, leadsSession: false }));
const bytesByPid = new Map([
  [100, 10],
  [101, 20],
  [200, 30],
  [201, 1],
  [202, 500],
  [300, 40],
]);
const sessions = [
  { taskId: 'b', name: 'Light', pid: 300 },
  { taskId: 'a', name: 'Heavy', pid: 200 },
];

/** One listens under a task's shell, and Dash itself. */
const portsByPid = new Map([
  [202, [3000]],
  [100, [9222]],
]);

/** What each session and Dash hold of `listing`. */
const ownershipOf = (listing: ProcRow[]) =>
  processOwnership(listing, { listed: background(...sessions.map((s) => s.pid)), dashPid: 100 });

function report(
  listing: ProcRow[],
  thresholdBytes = 1_000,
  bytes = bytesByPid,
  detached: TaskDetached[] = [],
) {
  const ownership = ownershipOf(listing);
  const held = {
    bytesByPid: bytes,
    sessions,
    ownership,
    detached,
    portsByPid,
    flagsProcesses: true,
    unlistedHomes: 0,
  };
  return buildSystemReport({
    ...held,
    rows: listing,
    ...sumMemory({ ...held, dashPids: [100, 101] }),
    at: NOW,
    metric: 'footprint',
    machine: { totalBytes: 16_000, availableBytes: 4_000 },
    pressure: 'normal',
    thresholdBytes,
    cpu: { cores: 8, load: [3, 2, 1] },
  });
}

describe('buildSystemReport', () => {
  it('gives the machine, Dash with every session, and each session heaviest first with what it started', () => {
    expect(report(rows)).toEqual({
      sampledAt: NOW,
      unlistedHomes: 0,
      metric: 'footprint',
      machine: { totalBytes: 16_000, availableBytes: 4_000 },
      pressure: 'normal',
      dashBytes: 601,
      thresholdBytes: 1_000,
      level: 'ok',
      cpu: { cores: 8, load: [3, 2, 1] },
      tasks: [
        {
          taskId: 'a',
          name: 'Heavy',
          archived: false,
          memoryBytes: 531,
          processes: [
            {
              pid: 201,
              startedAt: NOW - 700 * 1000,
              command: 'electron .',
              program: { name: 'electron', isApp: false },
              ageSec: 700,
              memoryBytes: 501,
              processCount: 2,
              ports: [3000],
              endCount: 2,
              detached: false,
              leftRunning: false,
            },
          ],
        },
        { taskId: 'b', name: 'Light', archived: false, memoryBytes: 40, processes: [] },
      ],
    });
  });

  it("gives the warning's verdict", () => {
    expect(report(rows, 601).level).toBe('warn');
  });

  it('leaves out a session whose process is gone', () => {
    const got = report(rows.filter((r) => r.pid !== 300));
    expect(got.tasks.map((t) => t.taskId)).toEqual(['a']);
  });

  it('is still a report where there is no ps: Dash alone, and no tasks', () => {
    // Only Electron's own processes are measured there.
    const dash = new Map([
      [100, 10],
      [101, 20],
    ]);
    const got = report([], 1_000, dash);
    expect(got.tasks).toEqual([]);
    expect(got.dashBytes).toBe(30);
    expect(got.machine).toEqual({ totalBytes: 16_000, availableBytes: 4_000 });
  });
});

describe('a process left running', () => {
  // 200 session a ─┬─ 201 old and heavy with 202 under it
  //                ├─ 203 as old, light
  //                └─ 204 as heavy, young
  // 300 session b
  const old = 3_600;
  const GIB = 1024 ** 3;
  const listing = [
    { pid: 200, ppid: 1, rssKb: 0, command: 'claude', startedAt: NOW - old * 1000 },
    { pid: 201, ppid: 200, rssKb: 0, command: 'electron .', startedAt: NOW - old * 1000 },
    { pid: 202, ppid: 201, rssKb: 0, command: 'renderer', startedAt: NOW - old * 1000 },
    { pid: 203, ppid: 200, rssKb: 0, command: 'node mcp.js', startedAt: NOW - old * 1000 },
    { pid: 204, ppid: 200, rssKb: 0, command: 'tsc', startedAt: NOW - (old - 1) * 1000 },
    { pid: 300, ppid: 1, rssKb: 0, command: 'claude', startedAt: NOW - old * 1000 },
  ].map((r): ProcRow => ({ ...r, leadsSession: false }));
  const bytes = new Map([
    [201, 1],
    [202, GIB - 1],
    [203, GIB - 1],
    [204, 2 * GIB],
  ]);

  it('is marked in the report, by the age and memory of the whole subtree', () => {
    const [task] = report(listing, 1_000, bytes).tasks;
    expect(task!.processes.filter((p) => p.leftRunning).map((p) => p.pid)).toEqual([201]);
    expect(task!.processes).toHaveLength(3);
  });

  it("is on its task in the icon's snapshot, and nothing else is", () => {
    const held = {
      at: NOW,
      rows: listing,
      bytesByPid: bytes,
      sessions,
      ownership: ownershipOf(listing),
      detached: [],
      portsByPid: new Map(),
      flagsProcesses: true,
      unlistedHomes: 0,
    };
    const { tasks } = sumMemory({ ...held, dashPids: [] });
    const got = withLeftRunning(tasks, held);
    expect(got.map((t) => [t.taskId, t.leftRunning.map((p) => p.pid)])).toEqual([
      ['a', [201]],
      ['b', []],
    ]);
  });

  it('is nothing while the metric may be a stray one', () => {
    const held = {
      at: NOW,
      rows: listing,
      bytesByPid: bytes,
      sessions,
      ownership: ownershipOf(listing),
      detached: [],
      portsByPid: new Map(),
      flagsProcesses: false,
      unlistedHomes: 0,
    };
    const { tasks } = sumMemory({ ...held, dashPids: [] });
    expect(withLeftRunning(tasks, held).flatMap((t) => t.leftRunning)).toEqual([]);
  });

  it("is nothing under a session whose pid is another program's by now", () => {
    const taken = listing.map((r) => (r.pid === 200 ? { ...r, command: 'vim' } : r));
    expect(report(taken, 1_000, bytes).tasks[0]!.processes).toEqual([]);
  });
});

describe('what runs on its own', () => {
  // Beside the two sessions: 400 ten minutes old with 401 under it, 500 a second younger.
  const listing = [
    ...rows,
    { pid: 400, ppid: 1, rssKb: 0, command: 'python serve.py', startedAt: NOW - 600 * 1000 },
    { pid: 401, ppid: 400, rssKb: 0, command: 'python', startedAt: NOW - 1000 },
    { pid: 402, ppid: 400, rssKb: 0, command: 'zsh', startedAt: NOW - 1000 },
    { pid: 403, ppid: 402, rssKb: 0, command: 'vim', startedAt: NOW - 1000 },
    { pid: 500, ppid: 1, rssKb: 0, command: 'node watch.js', startedAt: NOW - 599 * 1000 },
    // 402 is a terminal's shell.
  ].map((r): ProcRow => ({ ...r, leadsSession: r.pid === 402 }));
  const bytes = new Map([...bytesByPid, [400, 7], [401, 2], [500, 9_000]]);
  const old = { tops: [400], pids: new Set([400, 401, 402, 403]) };
  const young = { tops: [500], pids: new Set([500]) };
  const label = (taskId: string, archived = false) => ({ taskId, name: taskId, archived });

  it("is told with its own size and how much of it Stop ends, and is in neither the task's figure nor Dash's", () => {
    const got = report(listing, 1_000, bytes, [{ ...label('a'), ...old }]);
    expect(got.dashBytes).toBe(report(rows).dashBytes);
    expect(got.tasks[0]).toMatchObject({ taskId: 'a', memoryBytes: 531 });
    expect(got.tasks[0]!.processes).toMatchObject([
      { pid: 201, detached: false },
      { pid: 400, detached: true, leftRunning: true, memoryBytes: 9, processCount: 4, endCount: 2 },
    ]);
  });

  it('lists a task that has nothing else, after the sessions and with no figure of its own', () => {
    const got = report(listing, 1_000, bytes, [{ ...label('c', true), ...young }]);
    expect(got.tasks.map((t) => [t.taskId, t.archived, t.memoryBytes])).toEqual([
      ['a', false, 531],
      ['b', false, 40],
      ['c', true, null],
    ]);
  });

  it("is in the icon's snapshot from ten minutes on, at any size, also while the metric may be a stray one", () => {
    const held = {
      at: NOW,
      rows: listing,
      bytesByPid: bytes,
      sessions,
      ownership: ownershipOf(listing),
      detached: [
        { ...label('c'), ...old },
        { ...label('d'), ...young },
      ],
      portsByPid: new Map(),
      flagsProcesses: false,
      unlistedHomes: 0,
    };
    const { tasks } = sumMemory({ ...held, dashPids: [] });
    expect(
      withLeftRunning(tasks, held).map((t) => [t.taskId, t.leftRunning.map((p) => p.pid)]),
    ).toEqual([
      ['a', []],
      ['b', []],
      ['c', [400]],
    ]);
  });
});

describe("after Claude Code's supervisor came to hang under a task", () => {
  const tree: ProcRow[] = restartTree.map((r) => ({ ...r, rssKb: 0, startedAt: 0 }));
  /** Every process holds as many bytes as its pid. */
  const byPid = new Map(tree.map((r) => [r.pid, r.pid]));
  const total = (...pids: number[]) => pids.reduce((sum, pid) => sum + pid, 0);
  const tasks = [
    { taskId: 'a', name: 'A', pid: 200 },
    { taskId: 'b', name: 'B', pid: 232 },
  ];
  const held = (rows = tree) => ({
    bytesByPid: byPid,
    sessions: tasks,
    ownership: processOwnership(rows, { listed: RESTART_SESSIONS, dashPid: 100 }),
    dashPids: [100, 101],
  });
  const aHolds = total(200, 210, 211, 212, 213, 220, 260);

  it('gives each task its own memory only, and counts nobody else’s session', () => {
    expect(sumMemory(held())).toEqual({
      totalBytes: aHolds + total(232, 233) + total(100, 101, 110),
      tasks: [
        { taskId: 'a', name: 'A', bytes: aHolds },
        { taskId: 'b', name: 'B', bytes: total(232, 233) },
      ],
    });
  });

  it("lists what the task started, with none of the supervisor's", () => {
    const report = buildSystemReport({
      ...held(),
      ...sumMemory(held()),
      detached: [],
      portsByPid: new Map(),
      flagsProcesses: true,
      unlistedHomes: 0,
      rows: tree,
      at: 0,
      metric: 'rss',
      machine: null,
      pressure: null,
      thresholdBytes: 1,
      cpu: { cores: 1, load: [0, 0, 0] },
    });
    expect(report.tasks.map((t) => [t.taskId, t.processes])).toMatchObject([
      [
        'a',
        [
          { pid: 210, memoryBytes: total(210, 211, 212, 213, 220), processCount: 5 },
          { pid: 260, memoryBytes: 260, processCount: 1 },
        ],
      ],
      ['b', [{ pid: 233 }]],
    ]);
  });

  it('leaves it out of Dash too, when it hangs under one of its own attach clients', () => {
    const moved = tree.map((r) => (r.pid === 230 ? { ...r, ppid: 110 } : r));
    expect(sumMemory(held(moved)).totalBytes).toBe(aHolds + total(232, 233) + total(100, 101, 110));
  });
});

describe('sumMemory', () => {
  const byPid = new Map([
    [100, 100],
    [101, 50],
    [110, 5],
    [200, 7],
    [201, 3],
  ]);
  const row = (pid: number, ppid: number, command = ''): ProcRow => ({
    pid,
    ppid,
    rssKb: 0,
    startedAt: 0,
    leadsSession: false,
    command,
  });
  const listing = (sessionParent: number, dashParent = 1): ProcRow[] => [
    row(100, dashParent),
    row(101, 100),
    row(110, 101),
    row(200, sessionParent, 'claude'),
    row(201, 200),
  ];
  const sum = (rows: ProcRow[]) =>
    sumMemory({
      bytesByPid: byPid,
      sessions: [{ taskId: 'a', name: 'A', pid: 200 }],
      ownership: processOwnership(rows, { listed: background(200), dashPid: 100 }),
      dashPids: [100, 101, 100],
    });

  it.each([
    ['beside Dash', listing(1), 10],
    ['under Dash, still as its task', listing(110), 10],
    ['above the Dash that measures, which it runs', listing(1, 201), 165],
    ['without ps, by its own process alone', [], 7],
  ])('counts each process once, a session %s', (_where, rows, taskBytes) => {
    const got = sum(rows);
    expect(got.tasks).toEqual([{ taskId: 'a', name: 'A', bytes: taskBytes }]);
    expect(got.totalBytes).toBe(rows.length > 0 ? 165 : 157);
  });
});

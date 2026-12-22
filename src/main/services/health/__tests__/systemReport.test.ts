import { describe, expect, it } from 'vitest';
import type { ProcRow } from '../processTree';
import { buildSystemReport, sumMemory } from '../systemReport';
import { processOwnership } from '../taskOwnership';
import { RESTART_SESSION_PIDS, restartTree } from './helpers/restartTree';

// 100 Dash ── 101 renderer
// 200 session a ── 201 zsh ── 202 dev app
// 300 session b
const rows: ProcRow[] = [
  { pid: 100, ppid: 1, rssKb: 0, command: 'Dash', elapsedSec: 900 },
  { pid: 101, ppid: 100, rssKb: 0, command: 'Dash Helper', elapsedSec: 900 },
  { pid: 200, ppid: 1, rssKb: 0, command: 'claude', elapsedSec: 800 },
  { pid: 201, ppid: 200, rssKb: 0, command: '/bin/zsh -c dev', elapsedSec: 700 },
  { pid: 202, ppid: 201, rssKb: 0, command: 'electron .', elapsedSec: 699 },
  { pid: 300, ppid: 1, rssKb: 0, command: 'claude', elapsedSec: 10 },
];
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

function report(listing: ProcRow[], thresholdBytes = 1_000, bytes = bytesByPid) {
  const facts = { sessionPids: new Set(sessions.map((s) => s.pid)), dashPid: 100 };
  const held = { bytesByPid: bytes, sessions, ownership: processOwnership(listing, facts) };
  return buildSystemReport({
    ...held,
    rows: listing,
    ...sumMemory({ ...held, dashPids: [100, 101] }),
    at: 5_000,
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
      sampledAt: 5_000,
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
          memoryBytes: 531,
          processes: [
            { pid: 201, command: 'electron .', ageSec: 700, memoryBytes: 501, processCount: 2 },
          ],
        },
        { taskId: 'b', name: 'Light', memoryBytes: 40, processes: [] },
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

describe("after Claude Code's supervisor came to hang under a task", () => {
  const tree: ProcRow[] = restartTree.map((r) => ({ ...r, rssKb: 0, elapsedSec: 60 }));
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
    ownership: processOwnership(rows, { sessionPids: RESTART_SESSION_PIDS, dashPid: 100 }),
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
  const listing = (sessionParent: number, dashParent = 1): ProcRow[] => [
    { pid: 100, ppid: dashParent, rssKb: 0 },
    { pid: 101, ppid: 100, rssKb: 0 },
    { pid: 110, ppid: 101, rssKb: 0 },
    { pid: 200, ppid: sessionParent, rssKb: 0, command: 'claude' },
    { pid: 201, ppid: 200, rssKb: 0 },
  ];
  const sum = (rows: ProcRow[]) =>
    sumMemory({
      bytesByPid: byPid,
      sessions: [{ taskId: 'a', name: 'A', pid: 200 }],
      ownership: processOwnership(rows, { sessionPids: new Set([200]), dashPid: 100 }),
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

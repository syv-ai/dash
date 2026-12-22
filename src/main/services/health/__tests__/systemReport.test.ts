import { describe, expect, it } from 'vitest';
import type { ProcRow } from '../processTree';
import { buildSystemReport, sumMemory, withLeftRunning } from '../systemReport';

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
  const held = { rows: listing, bytesByPid: bytes, sessions, flagsProcesses: true };
  return buildSystemReport({
    ...held,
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
            {
              pid: 201,
              command: 'electron .',
              ageSec: 700,
              memoryBytes: 501,
              processCount: 2,
              leftRunning: false,
            },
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

describe('a process left running', () => {
  // 200 session a ─┬─ 201 old and heavy with 202 under it
  //                ├─ 203 as old, light
  //                └─ 204 as heavy, young
  // 300 session b
  const old = 3_600;
  const GIB = 1024 ** 3;
  const listing: ProcRow[] = [
    { pid: 200, ppid: 1, rssKb: 0, command: 'claude', elapsedSec: old },
    { pid: 201, ppid: 200, rssKb: 0, command: 'electron .', elapsedSec: old },
    { pid: 202, ppid: 201, rssKb: 0, command: 'renderer', elapsedSec: old },
    { pid: 203, ppid: 200, rssKb: 0, command: 'node mcp.js', elapsedSec: old },
    { pid: 204, ppid: 200, rssKb: 0, command: 'tsc', elapsedSec: old - 1 },
    { pid: 300, ppid: 1, rssKb: 0, command: 'claude', elapsedSec: old },
  ];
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
    const held = { rows: listing, bytesByPid: bytes, sessions, flagsProcesses: true };
    const { tasks } = sumMemory({ ...held, dashPids: [] });
    const got = withLeftRunning(tasks, held);
    expect(got.map((t) => [t.taskId, t.leftRunning.map((p) => p.pid)])).toEqual([
      ['a', [201]],
      ['b', []],
    ]);
  });

  it('is nothing while the metric may be a stray one', () => {
    const held = { rows: listing, bytesByPid: bytes, sessions, flagsProcesses: false };
    const { tasks } = sumMemory({ ...held, dashPids: [] });
    expect(withLeftRunning(tasks, held).flatMap((t) => t.leftRunning)).toEqual([]);
  });

  it("is nothing under a session whose pid is another program's by now", () => {
    const taken = listing.map((r) => (r.pid === 200 ? { ...r, command: 'vim' } : r));
    expect(report(taken, 1_000, bytes).tasks[0]!.processes).toEqual([]);
  });
});

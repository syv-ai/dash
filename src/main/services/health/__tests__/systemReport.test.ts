import { describe, expect, it } from 'vitest';
import type { ProcRow } from '../processTree';
import { buildSystemReport, sumMemory } from '../systemReport';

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
  const held = { rows: listing, bytesByPid: bytes, sessions };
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

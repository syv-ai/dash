import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DevMemoryLog, MEMORY_LOG_FILE, MEMORY_LOG_ROTATED_FILE } from '../devMemoryLog';

let dir: string;
let now: number;
const lines = (file = MEMORY_LOG_FILE) =>
  fs
    .readFileSync(path.join(dir, file), 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memlog-'));
  now = Date.parse('2026-12-01T10:00:00Z');
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('DevMemoryLog', () => {
  it('writes nothing until started', () => {
    const log = new DevMemoryLog(() => now);
    log.event('task.selected', { taskId: 't1' });
    log.sample({ dash: { main: 1 } });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('writes events and samples as one line each', () => {
    const log = new DevMemoryLog(() => now);
    log.start(dir);
    log.event('task.selected', { taskId: 't1' });
    now += 30_000;
    log.sample({ uptimeS: 60 });
    expect(lines()).toEqual([
      { t: '2026-12-01T10:00:00.000Z', type: 'event', name: 'task.selected', taskId: 't1' },
      { t: '2026-12-01T10:00:30.000Z', type: 'sample', uptimeS: 60 },
    ]);
  });

  it('gets the renderer’s report by asking for it, or null when no reply lands in time', async () => {
    vi.useFakeTimers();
    try {
      const log = new DevMemoryLog(() => now);
      log.start(dir);
      log.noteRenderer({ domNodes: 1 }); // unasked: dropped
      const answered = log.requestRenderer(() => log.noteRenderer({ domNodes: 4000 }), 5000);
      await expect(answered).resolves.toEqual({ domNodes: 4000 });

      const silent = log.requestRenderer(() => {}, 5000);
      vi.advanceTimersByTime(5000);
      await expect(silent).resolves.toBeNull();
      log.noteRenderer({ domNodes: 2 }); // too late: dropped, nothing waits
    } finally {
      vi.useRealTimers();
    }
  });

  it('rotates past 2 MB into the .1 file, replacing the last one', () => {
    fs.writeFileSync(path.join(dir, MEMORY_LOG_ROTATED_FILE), 'oldest\n');
    fs.writeFileSync(path.join(dir, MEMORY_LOG_FILE), `${'x'.repeat(2 * 1024 * 1024 + 1)}\n`);
    const log = new DevMemoryLog(() => now);
    log.start(dir);
    log.event('app.started');
    expect(lines()).toEqual([
      { t: '2026-12-01T10:00:00.000Z', type: 'event', name: 'app.started' },
    ]);
    expect(fs.statSync(path.join(dir, MEMORY_LOG_ROTATED_FILE)).size).toBeGreaterThan(
      2 * 1024 * 1024,
    );
  });

  it('never throws on a failed write, and says so once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = new DevMemoryLog(() => now);
    log.start(path.join(dir, 'missing', 'folder'));
    expect(() => {
      log.event('a');
      log.event('b');
    }).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

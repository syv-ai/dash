import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthWatcher } from '@main/services/health';
import { BYTES_PER_GB, type SystemReport, type TaskProcess } from '@shared/systemHealth';
import { createRegistry, type Registry } from '../../registry';
import { fakeLookups, makeProject, makeTask } from '../../__tests__/fixtures';
import { registerSystemCapabilities } from '../system';

const proc = (pid: number, over: Partial<TaskProcess> = {}): TaskProcess => ({
  pid,
  startedAt: 1,
  command: 'electron .',
  program: { name: 'electron', isApp: false },
  ageSec: 60,
  memoryBytes: BYTES_PER_GB,
  processCount: 9,
  ports: [],
  endCount: 9,
  detached: false,
  leftRunning: false,
  ...over,
});
const usage = (taskId: string, gb: number) => ({
  taskId,
  name: `Task ${taskId}`,
  archived: false,
  memoryBytes: gb * BYTES_PER_GB,
  processes: [proc(4711)],
});
const makeReport = (over: Partial<SystemReport> = {}): SystemReport => ({
  sampledAt: Date.parse('2026-12-22T10:15:00.000Z'),
  metric: 'footprint',
  machine: { totalBytes: 64, availableBytes: 20 },
  pressure: 'normal',
  dashBytes: 25,
  thresholdBytes: 30,
  level: 'ok',
  cpu: { cores: 12, load: [8.1, 6.4, 5.9] },
  tasks: [usage('other', 9), usage('me', 5), usage('child', 1), usage('deleted', 1)],
  unlistedHomes: 0,
  ...over,
});

const orch = { kind: 'orchestrator' } as const;
const asTask = (taskId: string) => ({ kind: 'task', taskId }) as const;

let me: ReturnType<typeof makeTask>;
let report: SystemReport;
let registry: Registry;
let watcher: HealthWatcher | null;
const unsubscribe = vi.fn(() => {
  watcher = null;
});

beforeEach(() => {
  unsubscribe.mockClear();
  watcher = null;
  report = makeReport();
  me = makeTask({ id: 'me', projectId: 'pA', dashAccess: true });
  const lookups = fakeLookups(
    [makeProject({ id: 'pA' })],
    [
      me,
      makeTask({ id: 'child', projectId: 'pA', parentTaskId: 'me' }),
      makeTask({ id: 'other', projectId: 'pA' }),
    ],
  );
  registry = createRegistry(lookups);
  registerSystemCapabilities(registry, {
    read: async () => report,
    watch: (w) => {
      watcher = w;
      return unsubscribe;
    },
    getTask: lookups.getTask,
  });
});

describe('system.get', () => {
  const taskIds = async (caller: Parameters<Registry['call']>[0]) =>
    ((await registry.call(caller, 'system.get', {})) as SystemReport).tasks.map((t) => t.taskId);

  it('gives a task the whole machine, and only its own and its children’s usage', async () => {
    // Without what only the popover needs.
    const shown = {
      pid: 4711,
      command: 'electron .',
      ageSec: 60,
      memoryBytes: BYTES_PER_GB,
      processCount: 9,
      ports: [],
      detached: false,
      leftRunning: false,
    };
    expect(await registry.call(asTask('me'), 'system.get', {})).toEqual({
      sampledAt: '2026-12-22T10:15:00.000Z',
      memory: {
        metric: 'footprint',
        totalBytes: 64,
        availableBytes: 20,
        pressure: 'normal',
        dashBytes: 25,
        warningBytes: 30,
        level: 'ok',
      },
      cpu: { cores: 12, load: [8.1, 6.4, 5.9] },
      unlistedHomes: 0,
      tasks: [
        { ...usage('me', 5), processes: [shown] },
        { ...usage('child', 1), processes: [shown] },
      ],
    });
  });

  it('gives the orchestrator every task Dash knows', async () => {
    expect(await taskIds(orch)).toEqual(['other', 'me', 'child']);
  });

  it('lists what a deleted task left for the orchestrator alone', async () => {
    const left = { ...usage('gone', 0), name: null, memoryBytes: null };
    report = makeReport({ tasks: [usage('me', 5), left] });
    expect(await taskIds(orch)).toEqual(['me', 'gone']);
    expect(await taskIds(asTask('me'))).toEqual(['me']);
  });

  it("lists a task's five heaviest processes, and one left running below them", async () => {
    const processes = [1, 2, 3, 4, 5, 6, 7].map((pid) => proc(pid, { leftRunning: pid === 7 }));
    report = makeReport({ tasks: [{ ...usage('me', 5), processes }] });
    const got = (await registry.call(orch, 'system.get', {})) as SystemReport;
    expect(got.tasks[0]!.processes.map((p) => p.pid)).toEqual([1, 2, 3, 4, 5, 7]);
  });

  it('says null where the machine could not be read', async () => {
    report = makeReport({ machine: null, pressure: null });
    expect(await registry.call(orch, 'system.get', {})).toMatchObject({
      memory: { totalBytes: null, availableBytes: null, pressure: null },
    });
  });
});

describe('system.watch', () => {
  function start(caller: Parameters<Registry['call']>[0], input: object = {}) {
    const abort = new AbortController();
    const lines: Array<Record<string, unknown>> = [];
    const ended = registry.call(caller, 'system.watch', input, {
      emit: (line) => void lines.push(line as Record<string, unknown>),
      signal: abort.signal,
    });
    return {
      ended,
      abort,
      /** Tell it a sample failed; the lines it printed for it. */
      fail: () => {
        lines.length = 0;
        watcher?.onFailure(new Error('no reading'));
        return [...lines];
      },
      /** Hand it a report; the lines it printed for it. */
      sample: (over: Partial<SystemReport> = {}) => {
        lines.length = 0;
        watcher?.onReport(makeReport(over));
        return [...lines];
      },
    };
  }

  it('prints the machine first, then only when the pressure or level changes', () => {
    const w = start(orch);
    expect(w.sample()).toEqual([
      {
        event: 'system',
        memory: expect.objectContaining({ metric: 'footprint', dashBytes: 25, level: 'ok' }),
        cpu: { cores: 12, load: [8.1, 6.4, 5.9] },
      },
    ]);
    expect(w.sample({ dashBytes: 29 })).toEqual([]);
    expect(w.sample({ pressure: 'warn' })).toMatchObject([
      { event: 'system', memory: { pressure: 'warn', level: 'warn' } },
    ]);
    expect(w.sample({ pressure: 'warn' })).toEqual([]);
    expect(w.sample({ pressure: 'critical' })).toMatchObject([{ memory: { level: 'critical' } }]);
  });

  it("holds the threshold's warn until Dash is under 90% of it, while pressure goes out at once", () => {
    const w = start(orch);
    const total = (dashBytes: number, over: Partial<SystemReport> = {}) =>
      w.sample({ dashBytes, thresholdBytes: 600, ...over });
    expect(total(598)).toMatchObject([{ memory: { level: 'ok' } }]);
    expect(total(602)).toMatchObject([{ memory: { level: 'warn', dashBytes: 602 } }]);
    for (const wavering of [598, 602, 541, 602]) expect(total(wavering)).toEqual([]);
    expect(total(598, { pressure: 'critical' })).toMatchObject([
      { memory: { pressure: 'critical', level: 'critical' } },
    ]);
    expect(total(598)).toMatchObject([{ memory: { pressure: 'normal', level: 'warn' } }]);
    expect(total(539)).toMatchObject([{ memory: { level: 'ok' } }]);
    expect(total(598)).toEqual([]);
  });

  it('asks a raised threshold afresh', () => {
    const w = start(orch);
    w.sample({ dashBytes: 95, thresholdBytes: 60 });
    expect(w.sample({ dashBytes: 95, thresholdBytes: 100 })).toMatchObject([
      { memory: { level: 'ok' } },
    ]);
  });

  it('keeps the last known pressure through a sample that could not read it', () => {
    const w = start(orch);
    w.sample({ pressure: 'critical' });
    expect(w.sample({ pressure: null })).toEqual([]);
    expect(w.sample({ pressure: 'critical' })).toEqual([]);
    expect(w.sample({ pressure: 'normal' })).toMatchObject([{ memory: { level: 'ok' } }]);
  });

  it('calls the pressure unknown, once, after three samples in a row without it', () => {
    const w = start(orch);
    w.sample({ pressure: 'critical' });
    expect(w.sample({ pressure: null })).toEqual([]);
    expect(w.sample({ pressure: null })).toEqual([]);
    expect(w.sample({ pressure: null })).toMatchObject([
      { event: 'system', memory: { pressure: null, level: 'ok' } },
    ]);
    expect(w.sample({ pressure: null })).toEqual([]);
    expect(w.sample({ pressure: 'normal' })).toMatchObject([{ memory: { pressure: 'normal' } }]);
  });

  it('keeps a line’s metric, bytes and level together as the pressure changes in another metric', () => {
    const rss: Partial<SystemReport> = { metric: 'rss', pressure: 'warn', dashBytes: 29 };
    const inFootprint = {
      event: 'system',
      memory: { metric: 'footprint', dashBytes: 25, pressure: 'warn', level: 'warn' },
    };

    const lasting = start(orch);
    lasting.sample();
    expect(lasting.sample(rss)).toMatchObject([inFootprint]);
    expect(lasting.sample(rss)).toEqual([]);
    expect(lasting.sample(rss)).toMatchObject([{ memory: { metric: 'rss', dashBytes: 29 } }]);
    expect(lasting.sample(rss)).toEqual([]);

    const stray = start(orch);
    stray.sample();
    expect(stray.sample(rss)).toMatchObject([inFootprint]);
    expect(stray.sample({ pressure: 'warn' })).toEqual([]);
  });

  it('compares no bytes with a sample in another metric, until three in a row carry it', () => {
    const w = start(orch, { memoryAboveGb: 10 });
    const small = { dashBytes: 25, tasks: [usage('me', 5)] };
    // RSS of the same processes, past both lines.
    const rss: Partial<SystemReport> = {
      metric: 'rss',
      dashBytes: 31,
      tasks: [usage('me', 12)],
    };
    w.sample(small);
    expect(w.sample(rss)).toEqual([]);
    expect(w.sample(rss)).toEqual([]);
    expect(w.sample(small)).toEqual([]);
    expect(w.sample(rss)).toEqual([]);
    expect(w.sample(rss)).toEqual([]);
    expect(w.sample(rss)).toMatchObject([
      { event: 'system', memory: { metric: 'rss', level: 'warn' } },
      { event: 'task-memory', taskId: 'me', above: true },
    ]);
    expect(w.sample(rss)).toEqual([]);
  });

  it('still says a task ended, or pressure rose, in a sample in another metric', () => {
    const w = start(orch, { memoryAboveGb: 10 });
    w.sample({ tasks: [usage('me', 12)] });
    expect(w.sample({ metric: 'rss', pressure: 'warn', tasks: [] })).toMatchObject([
      { event: 'system', memory: { pressure: 'warn' } },
      { event: 'task-memory', taskId: 'me', above: false },
    ]);
  });

  it('reports a task once as it reaches the size, and once it is under 90% of it', () => {
    const w = start(orch, { memoryAboveGb: 10 });
    const me = (gb: number) => w.sample({ tasks: [usage('me', gb)] });
    const line = (gb: number, above: boolean) => ({
      event: 'task-memory',
      taskId: 'me',
      name: 'Task me',
      memoryBytes: gb * BYTES_PER_GB,
      above,
    });
    // One already there is reported with the first sample.
    expect(me(10)).toEqual([expect.objectContaining({ event: 'system' }), line(10, true)]);
    expect(me(12)).toEqual([]);
    expect(me(9.5)).toEqual([]);
    expect(me(8.5)).toEqual([line(8.5, false)]);
    expect(me(9.5)).toEqual([]);
    expect(me(11)).toEqual([line(11, true)]);
    expect(w.sample({ tasks: [] })).toEqual([line(0, false)]);
    expect(w.sample({ tasks: [] })).toEqual([]);
  });

  it('reports a process left running once, until it ends or its session does', () => {
    const w = start(orch);
    const running = (...processes: TaskProcess[]) =>
      w.sample({ tasks: [{ ...usage('me', 5), processes }] }).filter((l) => l.event !== 'system');
    const began = {
      event: 'left-running',
      taskId: 'me',
      name: 'Task me',
      process: {
        pid: 7,
        command: 'electron .',
        ageSec: 60,
        memoryBytes: BYTES_PER_GB,
        processCount: 9,
        detached: false,
      },
    };
    const ended = { event: 'left-running-ended', taskId: 'me', pid: 7 };
    // One already there is reported with the first sample.
    expect(running(proc(7, { leftRunning: true }), proc(8))).toEqual([began]);
    expect(running(proc(7, { leftRunning: true }), proc(8))).toEqual([]);
    // Lighter for a while, it hasn't ended.
    expect(running(proc(7), proc(8))).toEqual([]);
    expect(running(proc(7, { leftRunning: true }))).toEqual([]);
    expect(running(proc(8))).toEqual([ended]);
    expect(running(proc(8))).toEqual([]);
    expect(running(proc(7, { leftRunning: true }))).toEqual([began]);
    expect(w.sample({ tasks: [] })).toEqual([ended]);
  });

  it('says nothing of a task the caller cannot see, nor of any without the flag', () => {
    const task = start(asTask('me'), { memoryAboveGb: 8 });
    expect(task.sample().map((l) => l.event)).toEqual(['system']);
    const flagless = start(orch);
    expect(flagless.sample({ tasks: [usage('me', 500)] }).map((l) => l.event)).toEqual(['system']);
  });

  it('refuses a size that is not above zero', async () => {
    await expect(start(orch, { memoryAboveGb: 0 }).ended).rejects.toMatchObject({ status: 400 });
  });

  it('lets go of the samples when the client goes away', async () => {
    const w = start(orch);
    w.sample();
    w.abort.abort();
    await w.ended;
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("ends, and lets go, once the caller's access is off", async () => {
    const w = start(asTask('me'));
    w.sample();
    me.dashAccess = false;
    expect(w.sample({ level: 'warn' })).toEqual([]);
    await expect(w.ended).rejects.toMatchObject({ status: 403 });
    expect(unsubscribe).toHaveBeenCalled();
  });

  it('ends with the reason after three failed samples in a row, not for a stray one', async () => {
    const w = start(orch);
    w.sample();
    w.fail();
    w.fail();
    w.sample();
    w.fail();
    w.fail();
    expect(unsubscribe).not.toHaveBeenCalled();
    w.fail();
    await expect(w.ended).rejects.toThrow('no reading');
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("ends at a failed sample too, once the caller's access is off", async () => {
    const w = start(asTask('me'));
    me.dashAccess = false;
    w.fail();
    await expect(w.ended).rejects.toMatchObject({ status: 403 });
    expect(unsubscribe).toHaveBeenCalled();
  });
});

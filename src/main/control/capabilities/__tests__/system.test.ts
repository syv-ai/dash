import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BYTES_PER_GB, type SystemReport } from '@shared/systemHealth';
import { createRegistry, type Registry } from '../../registry';
import { fakeLookups, makeProject, makeTask } from '../../__tests__/fixtures';
import { registerSystemCapabilities } from '../system';

const usage = (taskId: string, gb: number) => ({
  taskId,
  name: `Task ${taskId}`,
  memoryBytes: gb * BYTES_PER_GB,
  processes: [
    { pid: 4711, command: 'electron .', ageSec: 60, memoryBytes: BYTES_PER_GB, processCount: 9 },
  ],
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
  ...over,
});

const orch = { kind: 'orchestrator' } as const;
const asTask = (taskId: string) => ({ kind: 'task', taskId }) as const;

let me: ReturnType<typeof makeTask>;
let report: SystemReport;
let registry: Registry;
let listener: ((report: SystemReport) => void) | null;
const unsubscribe = vi.fn(() => {
  listener = null;
});

beforeEach(() => {
  unsubscribe.mockClear();
  listener = null;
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
    watch: (l) => {
      listener = l;
      return unsubscribe;
    },
    getTask: lookups.getTask,
  });
});

describe('system.get', () => {
  const taskIds = async (caller: Parameters<Registry['call']>[0]) =>
    ((await registry.call(caller, 'system.get', {})) as SystemReport).tasks.map((t) => t.taskId);

  it('gives a task the whole machine, and only its own and its children’s usage', async () => {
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
      tasks: [usage('me', 5), usage('child', 1)],
    });
  });

  it('gives the orchestrator every task Dash knows', async () => {
    expect(await taskIds(orch)).toEqual(['other', 'me', 'child']);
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
      /** Hand it a report; the lines it printed for it. */
      sample: (over: Partial<SystemReport> = {}) => {
        lines.length = 0;
        listener?.(makeReport(over));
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
    expect(w.sample({ dashBytes: 31, level: 'warn' })).toHaveLength(1);
    expect(w.sample({ level: 'warn', pressure: 'warn' })).toMatchObject([
      { event: 'system', memory: { pressure: 'warn' } },
    ]);
    expect(w.sample({ level: 'warn', pressure: 'warn' })).toEqual([]);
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
});

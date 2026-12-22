import { z } from 'zod';
import { BYTES_PER_GB, type SystemReport } from '@shared/systemHealth';
import type { Task } from '@shared/types';
import { defineCapability, type Registry } from '../registry';
import type { ScopeView } from '../scope';
import { INITIAL_WATCH_STATE, machineView, stepSystemWatch } from './systemWatch';

export interface SystemCapabilityDeps {
  /** A fresh report; calls close together share one. */
  read(): Promise<SystemReport>;
  /** The report of every sample while held, never before this returns; returns the unsubscribe. */
  watch(listener: (report: SystemReport) => void): () => void;
  getTask(id: string): Task | undefined;
}

const MEMORY_FIELDS =
  "memory.metric says what every byte count here means: footprint (macOS) is Activity Monitor's Memory, compressed pages included, so it does not match the RSS that ps prints; rss (Linux) is resident memory. memory.dashBytes is Dash and every task session together, against memory.warningBytes, the threshold of Dash's memory warning (level is ok, warn or critical).";

export function registerSystemCapabilities(registry: Registry, deps: SystemCapabilityDeps): void {
  const visibleTasks = (report: SystemReport, scope: ScopeView) =>
    report.tasks.filter(({ taskId }) => {
      const task = deps.getTask(taskId);
      return task !== undefined && scope.canSeeTask(task);
    });

  registry.register(
    defineCapability({
      name: 'system.get',
      summary: `Read the machine's memory, pressure and load, and what each running task you can see uses, heaviest first. ${MEMORY_FIELDS} Each entry of a task's processes (its five heaviest) is one thing its session started, such as a Bash call or an MCP server, with everything running under it: pid is its topmost process, command the program it runs, ageSec how long it has run. A task without a running session is not listed.`,
      input: z.object({}),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      handler: async (ctx) => {
        const report = await deps.read();
        return {
          sampledAt: new Date(report.sampledAt).toISOString(),
          ...machineView(report),
          tasks: visibleTasks(report, ctx.scope),
        };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'system.watch',
      summary: `Watch memory until stopped, printing a JSON line when a signal changes; meant to run in the background. First a {"event":"system","memory":…,"cpu":…} line, then another only when memory.pressure or memory.level changes. ${MEMORY_FIELDS} With --memory-above-gb it also prints {"event":"task-memory","taskId":…,"name":…,"memoryBytes":…,"above":true} when a task you can see reaches that size (at once for one already there), and the same with "above":false when it falls under 90% of it or its session ends (memoryBytes is then 0). Read what a task runs with \`dashctl system get\`. Dash takes a reading at least every 45 seconds. It runs until killed or Dash quits, and ends with an {"error":…} line once your access to Dash is turned off.`,
      input: z.object({
        memoryAboveGb: z
          .number()
          .positive()
          .optional()
          .describe('Also report each task whose memory reaches this many GB'),
      }),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      stream: true,
      handler: (ctx, { memoryAboveGb }, stream) =>
        new Promise<void>((resolve, reject) => {
          if (stream.signal.aborted) return resolve();
          const aboveBytes = memoryAboveGb === undefined ? undefined : memoryAboveGb * BYTES_PER_GB;
          let state = INITIAL_WATCH_STATE;
          const unsubscribe = deps.watch((report) => {
            try {
              // The caller's scope now: a watch outlives the moment it was allowed.
              const tasks = visibleTasks(report, ctx.rescope());
              const step = stepSystemWatch(state, { ...report, tasks }, { aboveBytes });
              state = step.state;
              for (const line of step.lines) stream.emit(line);
            } catch (err) {
              unsubscribe();
              reject(err);
            }
          });
          stream.signal.addEventListener('abort', () => {
            unsubscribe();
            resolve();
          });
        }),
    }),
  );
}

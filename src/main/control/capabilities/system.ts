import { z } from 'zod';
import { BYTES_PER_GB, type SystemReport, type TaskProcess } from '@shared/systemHealth';
import type { Task } from '@shared/types';
import type { HealthWatcher } from '@main/services/health';
import { defineCapability, type Registry } from '../registry';
import type { ScopeView } from '../scope';
import { INITIAL_WATCH_STATE, machineView, stepSystemWatch } from './systemWatch';

export interface SystemCapabilityDeps {
  /** A fresh report; calls close together share one. */
  read(): Promise<SystemReport>;
  /** Tells the watcher of every sample while held, never before this returns; returns the unsubscribe. */
  watch(watcher: HealthWatcher): () => void;
  getTask(id: string): Task | undefined;
}

/** One failed sample is a hiccup; after this many in a row a watch ends rather than go quiet. */
const MAX_FAILED_SAMPLES = 3;

const HEAVIEST_PROCESSES = 5;

/** The processes an answer lists for a task: its heaviest, and any other left running. */
export function shownProcesses(
  processes: readonly TaskProcess[],
): Omit<TaskProcess, 'startedAt' | 'program' | 'endCount'>[] {
  return processes
    .filter((p, i) => i < HEAVIEST_PROCESSES || p.leftRunning)
    .map(({ startedAt: _a, program: _p, endCount: _e, ...shown }) => shown);
}

const MEMORY_FIELDS =
  "memory.metric says what every byte count here means: footprint (macOS) is Activity Monitor's Memory, compressed pages included, so it does not match the RSS that ps prints; rss (Linux) is resident memory. memory.dashBytes is Dash and every task session together, against memory.warningBytes, the threshold of Dash's memory warning (level is ok, warn or critical).";

export function registerSystemCapabilities(registry: Registry, deps: SystemCapabilityDeps): void {
  const visibleTasks = (report: SystemReport, scope: ScopeView) =>
    report.tasks.filter(({ taskId, name }) => {
      const task = deps.getTask(taskId);
      if (task) return scope.canSeeTask(task);
      // A deleted task's project is not known either: for who sees them all.
      return name === null && scope.roles.has('orchestrator');
    });

  registry.register(
    defineCapability({
      name: 'system.get',
      summary: `Read the machine's memory, pressure and load, and what each task you can see uses, heaviest first. ${MEMORY_FIELDS} Each entry of a task's processes (its five heaviest, and any other with leftRunning) is one thing the task started, such as a Bash call or an MCP server, with everything running under it: pid is its topmost process, command the program it runs (values of flags and NAME=value assignments named for a secret, Bearer and Basic credentials and URL passwords are masked; a secret given any other way still shows), ageSec how long ago it started, ports the TCP ports it listens on, detached whether no session is above it any more, since the command or the session that started it ended (then it is not in the task's memoryBytes, and may be an app the person uses; while the task has a running session, that session may still be using it, as one restarted in place goes on waiting for its background commands), leftRunning whether it is detached and started at least ten minutes ago (not: has been detached that long), or has run under the session at least an hour and holds at least 1 GiB. A task without a running session is listed only while something it started still runs: memoryBytes is then null and archived says whether it is archived. One with name null is deleted; only an orchestrator sees those. A detached one whose environment the system doesn't show is not seen: on macOS, a program that ships with it or one that rewrites its own title. unlistedHomes is how many of Dash's Claude Code config folders never told their sessions: above 0, tasks in those are missing here.`,
      input: z.object({}),
      callers: ['orchestrator', 'task'],
      readOnly: true,
      handler: async (ctx) => {
        const report = await deps.read();
        return {
          sampledAt: new Date(report.sampledAt).toISOString(),
          ...machineView(report),
          unlistedHomes: report.unlistedHomes,
          tasks: visibleTasks(report, ctx.scope).map((task) => ({
            ...task,
            processes: shownProcesses(task.processes),
          })),
        };
      },
    }),
  );

  registry.register(
    defineCapability({
      name: 'system.watch',
      summary: `Watch memory until stopped, printing a JSON line when a signal changes; meant to run in the background. First a {"event":"system","memory":…,"cpu":…} line, then another only when memory.pressure, memory.level or memory.metric changes (a reading that fails, or comes in another metric, counts as a change only from its third time in a row; a warn from dashBytes holds until it is under 90% of memory.warningBytes). ${MEMORY_FIELDS} With --memory-above-gb it also prints {"event":"task-memory","taskId":…,"name":…,"memoryBytes":…,"above":true} when a task you can see reaches that size (at once for one already there), and the same with "above":false when it falls under 90% of it or its session ends (memoryBytes is then 0). It also prints {"event":"left-running","taskId":…,"name":…,"process":{"pid":…,"command":…,"ageSec":…,"memoryBytes":…,"processCount":…,"detached":…}} once for each process a task you can see started that has run at least an hour and holds at least 1 GiB, or that no session is above any more and that started at least ten minutes ago (detached is then true, and the task's session, where one runs, may still be using it; at once for one already there), and {"event":"left-running-ended","taskId":…,"pid":…} when that pid is no longer known as the task's: it ended, or no session is above it now and Dash can't see whose it is. pid is the top of a tree of processCount processes. To stop it, have the person press Stop beside it in Dash's memory popover, which ends only what is safe to, and asks first about a detached one; with nobody there, for one under a session, end what is under it, children first, then pid. Never go to or below a process under it that leads a session of its own (\`ps -o stat= -p <pid>\` has an \`s\` after its first letter): it may be another Claude Code session. \`kill <pid>\` alone ends only the top, often a shell, and what it ran goes on by itself. Read what a task runs with \`dashctl system get\`. Dash takes a reading at least every 45 seconds. It runs until killed or Dash quits, and ends with an {"error":…} line once your access to Dash is turned off, or after three readings in a row have failed.`,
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
          let failed = 0;
          const orEnd = (step: () => void) => {
            try {
              step();
            } catch (err) {
              unsubscribe();
              reject(err);
            }
          };
          // The caller's scope at each sample: a watch outlives the moment it was allowed.
          const unsubscribe = deps.watch({
            onReport: (report) =>
              orEnd(() => {
                const tasks = visibleTasks(report, ctx.rescope());
                failed = 0;
                const step = stepSystemWatch(state, { ...report, tasks }, { aboveBytes });
                state = step.state;
                for (const line of step.lines) stream.emit(line);
              }),
            onFailure: (err) =>
              orEnd(() => {
                ctx.rescope();
                if (++failed >= MAX_FAILED_SAMPLES) throw err;
              }),
          });
          stream.signal.addEventListener('abort', () => {
            unsubscribe();
            resolve();
          });
        }),
    }),
  );
}

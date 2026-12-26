import { Fragment, useCallback, useMemo, useState } from 'react';
import { HeartPulse, Power, Square } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
  type HealthPoint,
  type SystemHealthSnapshot,
  type TaskHealth,
  type TaskProcess,
} from '@shared/systemHealth';
import { AUTO_SLEEP_LABELS, useSettings } from '@renderer/state/settings';
import { cn } from '@renderer/lib';
import { ago, duration } from '@shared/time';
import {
  formatMemory,
  headroomLabel,
  healthSummary,
  machineShare,
  portsLabel,
  PRESSURE_LABEL,
  sleepIdleLabel,
  unlistedLabel,
} from './memoryWarning';
import { idleTaskIds, useRuntime } from '@renderer/state/runtime';
import { memoryColor } from '@renderer/features/usage';
import { selectTaskById, useProjects } from '@renderer/state/projects';
import {
  confirmStop,
  healthLive,
  sleepIdleTasks,
  sleepTaskFromHealth,
  stopLeftRunning,
  useSystemHealthStore,
} from './systemHealthStore';
import { useWatch } from '@renderer/platform';
import { useUi } from '@renderer/state/ui';
import { Button, Popover, PopoverContent, PopoverTrigger, TextLink } from '@renderer/ui/primitives';
import { DetailItem, DetailList } from '@renderer/ui/blocks';
import {
  Dot,
  IconButton,
  InfoTip,
  LEAD_FIGURE,
  ListRow,
  TimelineChart,
  TruncatedText,
  type TimelinePoint,
} from '@renderer/ui/components';

/** The heaviest tasks the popover lists. */
const TOP_TASKS = 5;
/** The timeline spans at least this, so a fresh one grows in from the right
 *  rather than stretching three points across. */
const MIN_SPAN_MS = 10 * 60_000;
/** Samples further apart than this (the hidden cadence's 5 min, missed twice,
 *  or sampling off) leave a gap in the line. */
const GAP_MS = 12 * 60_000;

/** The heaviest tasks, and any other with a process left running. */
function listedTasks(tasks: readonly TaskHealth[]): TaskHealth[] {
  return tasks.filter((t, i) => i < TOP_TASKS || t.leftRunning.length > 0);
}

/**
 * The sidebar's health icon: neutral while healthy, `warn` amber past the
 * threshold or under macOS's warn pressure, breathing under critical pressure
 * (`healthLevel`). Main samples faster while its popover is open.
 */
export function SystemHealthButton({
  rail = false,
  onSelectTask,
}: {
  /** On the collapsed sidebar's rail: the popover opens beside it. */
  rail?: boolean;
  onSelectTask: (projectId: string, taskId: string) => void;
}) {
  const on = useSettings((s) => s.systemHealthIcon);
  const snapshot = useSystemHealthStore((s) => s.snapshot);
  const [open, setOpen] = useState(false);

  useWatch(healthLive, open ? 'popover' : null);

  if (!on) return null;
  const level = snapshot?.level ?? 'ok';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton
          title="System health"
          description={healthSummary(snapshot)}
          data-level={level}
          variant={level === 'ok' ? 'default' : 'warn'}
        >
          <HeartPulse
            size={14}
            strokeWidth={1.8}
            className={cn(level === 'critical' && 'motion-safe:animate-breathe-few')}
          />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        side={rail ? 'right' : 'top'}
        align={rail ? 'end' : 'start'}
        surface="panel"
        className="w-92"
      >
        <HealthPanel
          snapshot={snapshot}
          onSelectTask={(projectId, taskId) => {
            setOpen(false);
            onSelectTask(projectId, taskId);
          }}
          onSlept={() => setOpen(false)}
          onOpenSettings={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

/** The popover: the title with its breathing dot (`memoryColor`), the figure
 *  and its timeline, the machine's facts, the heaviest tasks and the actions.
 *  @internal */
export function HealthPanel({
  snapshot,
  onSelectTask,
  onSlept,
  onOpenSettings,
}: {
  snapshot: SystemHealthSnapshot | null;
  onSelectTask: (projectId: string, taskId: string) => void;
  onSlept: () => void;
  onOpenSettings: () => void;
}) {
  const activity = useRuntime((s) => s.taskActivity);
  const activeTaskId = useProjects((s) => s.activeTaskId);
  // The lists and the orchestrator, which no list holds: whatever task a session is.
  const tasks = useProjects(
    useShallow((s) => ({ tasksByProject: s.tasksByProject, orchestrator: s.orchestrator })),
  );
  const autoSleepAfter = useSettings((s) => s.autoSleepAfter);
  const idle = useMemo(
    () => new Set(idleTaskIds(activity, activeTaskId)),
    [activity, activeTaskId],
  );
  const sleepLabel = sleepIdleLabel(idle.size);
  const listed = snapshot ? listedTasks(snapshot.tasks) : [];
  const anyButton = listed.some((t) => idle.has(t.taskId) || t.leftRunning.length > 0);

  function openAutoSleep() {
    onOpenSettings();
    useUi.getState().openSettings('performance#sessions');
  }

  return (
    <div className="grid">
      <header className="flex items-center justify-between gap-3 px-5 pt-5 pb-4">
        <h4 className="type-heading">System health</h4>
        {snapshot && (
          <Dot
            tone="neutral"
            size="md"
            pulse
            color={memoryColor((snapshot.totalBytes / snapshot.thresholdBytes) * 100)}
            label={headroomLabel(snapshot.totalBytes, snapshot.thresholdBytes)}
          />
        )}
      </header>
      {snapshot ? (
        <>
          <MemoryTimeline snapshot={snapshot} />
          <MachineMemory snapshot={snapshot} />
          <section className="grid gap-1 px-5 pt-5">
            <h5 className="type-label">Heaviest tasks</h5>
            {listed.length === 0 ? (
              snapshot.unlistedHomes === 0 && (
                <p className="type-caption">No task sessions are running.</p>
              )
            ) : (
              <div className="scrollbar-thin-hover -mx-2.5 grid max-h-65 overflow-y-auto">
                {listed.map((t) => {
                  const task = selectTaskById(tasks, t.taskId);
                  return (
                    <Fragment key={t.taskId}>
                      <ListRow
                        size="xs"
                        labelButton={{
                          // An archived task has no view to open.
                          disabled: !task || t.archived,
                          onClick: () => task && onSelectTask(task.projectId, task.id),
                        }}
                        trailing={
                          <>
                            <span className="tabular-nums">
                              {t.bytes === null ? withoutSession(t) : formatMemory(t.bytes)}
                            </span>
                            {idle.has(t.taskId) ? (
                              <IconButton
                                title="Put to sleep"
                                description="It wakes with its conversation when you open it"
                                size="sm"
                                onClick={() => sleepTaskFromHealth(t.taskId)}
                              >
                                <Power size={12} strokeWidth={1.8} />
                              </IconButton>
                            ) : (
                              // Another row's button, so the figures line up.
                              anyButton && <span aria-hidden className="size-6" />
                            )}
                          </>
                        }
                      >
                        {task?.name ?? t.name ?? 'From a deleted task'}
                      </ListRow>
                      {t.leftRunning.map((p) => (
                        <LeftRunningRow
                          key={p.pid}
                          taskId={t.taskId}
                          taskName={task?.name ?? t.name}
                          hasSession={t.bytes !== null}
                          process={p}
                        />
                      ))}
                    </Fragment>
                  );
                })}
              </div>
            )}
            {snapshot.unlistedHomes > 0 && (
              <p className="type-caption">{unlistedLabel(snapshot.unlistedHomes)}</p>
            )}
          </section>
        </>
      ) : (
        <p className="type-caption px-5">Measuring…</p>
      )}
      <footer className="flex items-center justify-between gap-3 px-5 pt-6 pb-5">
        <p className="type-caption">
          Auto-sleep {AUTO_SLEEP_LABELS[autoSleepAfter].toLowerCase()} ·{' '}
          <TextLink onClick={openAutoSleep}>Change</TextLink>
        </p>
        <Button
          variant="secondary"
          size="sm"
          disabled={!sleepLabel}
          onClick={() => {
            sleepIdleTasks();
            onSlept();
          }}
        >
          {sleepLabel ?? 'Nothing idle to sleep'}
        </Button>
      </footer>
    </div>
  );
}

/** What a task's row says in its memory's place when no session runs. */
function withoutSession({ name, archived }: TaskHealth): string | null {
  if (name === null) return null;
  return archived ? 'Archived' : 'Not running';
}

/** How long a process has run, and whether anything may still wait for it. */
function runningLabel({ ageSec, detached }: TaskProcess, hasSession: boolean): string {
  const running = `Running ${duration(ageSec * 1000)}`;
  if (!detached) return running;
  return hasSession ? `${running} · its session may still use it` : `${running} on its own`;
}

/** A process left running, under its task's row: what it runs, for how long, its memory and Stop,
 *  which asks first for one that runs on its own. */
function LeftRunningRow({
  taskId,
  taskName,
  hasSession,
  process,
}: {
  taskId: string;
  /** Null for a deleted task. */
  taskName: string | null;
  hasSession: boolean;
  process: TaskProcess;
}) {
  const { program } = process;
  const [stopping, setStopping] = useState(false);

  async function stop() {
    if (process.detached && !(await confirmStop({ name: taskName, hasSession }, process))) return;
    setStopping(true);
    await stopLeftRunning(taskId, process);
    setStopping(false);
  }

  return (
    <ListRow
      as="div"
      size="xs"
      indent={1}
      description={[runningLabel(process, hasSession), portsLabel(process.ports)]
        .filter(Boolean)
        .join(' · ')}
      descriptionWraps
      trailing={
        <>
          <span className="tabular-nums">{formatMemory(process.memoryBytes)}</span>
          <IconButton
            title="Stop"
            description="Ends this process and what it runs, but nothing it started detached"
            size="sm"
            disabled={stopping}
            onClick={() => void stop()}
          >
            <Square size={12} strokeWidth={1.8} />
          </IconButton>
        </>
      }
    >
      <TruncatedText text={program.isApp ? `${program.name}.app` : process.command} />
    </ListRow>
  );
}

/**
 * Dash's memory over the last two hours against the warning threshold: the
 * figure (the newest, or the point under the pointer, with its time), and the
 * line, green well under the threshold, amber as it nears, red over it
 * (`memoryColor`, a logged colour exception). Main keeps the record; each new sample traces in.
 * The figure and its headroom read the line's newest point, not the snapshot,
 * so the figure and the line's end can never disagree.
 */
function MemoryTimeline({ snapshot }: { snapshot: SystemHealthSnapshot }) {
  const history = useSystemHealthStore((s) => s.history);
  const [hovered, setHovered] = useState<TimelinePoint | null>(null);
  const threshold = snapshot.thresholdBytes;
  const points = useMemo(
    () => history.map((p: HealthPoint) => ({ at: p.at, value: p.totalBytes })),
    [history],
  );
  const colorAt = useCallback(
    (bytes: number) => memoryColor((bytes / threshold) * 100),
    [threshold],
  );
  const latest = points[points.length - 1] ?? {
    at: snapshot.sampledAt,
    value: snapshot.totalBytes,
  };
  const to = latest.at;
  const from = Math.min(points[0]?.at ?? to, to - MIN_SPAN_MS);
  const shown = hovered ?? latest;

  return (
    <div className="mx-5 grid gap-3 rounded-md bg-dialog-well px-4 pt-4 pb-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className={LEAD_FIGURE}>{formatMemory(shown.value)}</span>
        <span className="type-label tabular-nums">
          {hovered ? ago(hovered.at, latest.at, 'exact') : headroomLabel(latest.value, threshold)}
        </span>
      </div>
      <TimelineChart
        points={points}
        from={from}
        to={to}
        threshold={{ value: threshold, label: `${formatMemory(threshold)} warning` }}
        colorAt={colorAt}
        gapMs={GAP_MS}
        trace
        surface="dialog-well"
        onHover={setHovered}
        aria-label={`Dash and its sessions over the last ${duration(to - from)}: now ${formatMemory(latest.value)} of a ${formatMemory(threshold)} warning`}
      />
      <div className="flex justify-between">
        <span className="type-caption tabular-nums">{ago(from, to, 'exact')}</span>
        <span className="type-caption">Now</span>
      </div>
    </div>
  );
}

/** Why "Dash's share" is of installed memory (`machineShare`). */
const SHARE_HINT =
  "Dash's part of the memory installed, not of what's available. Available swings as other apps start and stop, so a share of it would jump about and pass 100% under pressure.";

/** The machine beside Dash's own figure: memory still available, Dash's share
 *  of what is installed (`machineShare`), and the OS's pressure where it has one. */
function MachineMemory({ snapshot }: { snapshot: SystemHealthSnapshot }) {
  const share = machineShare(snapshot);
  const { machine, pressure } = snapshot;
  if (!machine && !pressure) return null;
  return (
    <div className="px-5 pt-5">
      <DetailList numeric>
        {machine && (
          <DetailItem label="Available">
            {formatMemory(machine.availableBytes)} of {formatMemory(machine.totalBytes)}
          </DetailItem>
        )}
        {machine && share !== null && (
          <DetailItem
            label={
              <span className="flex items-center gap-1.5">
                Dash's share
                <InfoTip label="About Dash's share" content={SHARE_HINT} />
              </span>
            }
          >
            {Math.round(share)}% of installed
          </DetailItem>
        )}
        {pressure && (
          <DetailItem label="Memory pressure">
            <span className={cn(pressure !== 'normal' && 'text-warn')}>
              {PRESSURE_LABEL[pressure]}
            </span>
          </DetailItem>
        )}
      </DetailList>
    </div>
  );
}

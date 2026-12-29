/**
 * System health: how much memory Dash and its task sessions hold, the warning
 * and the sidebar's health icon (Settings → Performance). Main samples and
 * decides when to warn (`SystemHealthService`); the renderer shows the warning
 * and the icon and owns the settings.
 */

/** The OS's own verdict on memory (macOS `kern.memorystatus_vm_pressure_level`). */
export type MemoryPressure = 'normal' | 'warn' | 'critical';

/** What a byte count means: macOS physical footprint (Activity Monitor's Memory,
 *  compressed pages included), Linux RSS, Windows' private bytes, or the working
 *  set of Dash's own processes where it can't list the others. */
export type MemoryMetric = 'footprint' | 'rss' | 'private' | 'working_set';

/**
 * The default threshold for the memory measure each platform uses. macOS
 * measures physical footprint (Activity Monitor's Memory), which runs ~0.65
 * of the RSS the 8 GB default was tuned on, so 6 keeps the warning near where
 * it fired. Linux (RSS) still measures what 8 was tuned on, and Windows
 * (private bytes, which count what a process has asked for and not used) keeps it.
 */
export function memoryWarningDefaultGb(isMac: boolean): number {
  return isMac ? 6 : 8;
}

export const MEMORY_WARNING_MIN_GB = 0.5;
export const MEMORY_WARNING_MAX_GB = 256;

/** A threshold in GB the setting accepts: a garbage value gets the platform's
 *  default, the rest is held to MIN..MAX in half-GB steps. */
export function clampMemoryWarningGb(gb: number, isMac: boolean): number {
  if (!Number.isFinite(gb)) return memoryWarningDefaultGb(isMac);
  const half = Math.round(gb * 2) / 2;
  return Math.min(MEMORY_WARNING_MAX_GB, Math.max(MEMORY_WARNING_MIN_GB, half));
}

export const BYTES_PER_GB = 1024 ** 3;

/** Usage that crossed a line has come back only under this share of it, so a
 *  figure wavering around the line counts as one crossing. */
export const REARM_RATIO = 0.9;

/** The renderer's settings, pushed to main whenever they change. Main samples
 *  while either is on. */
export interface SystemHealthConfig {
  /** The memory warning (toast, or a desktop notification in the background). */
  alerts: boolean;
  /** The sidebar's health icon: a snapshot after every sample. */
  indicator: boolean;
  thresholdGb: number;
}

/** How the icon reads: `warn` past the threshold or under macOS's "warn"
 *  pressure, `critical` under its "critical" pressure. */
export type HealthLevel = 'ok' | 'warn' | 'critical';

export interface HealthReading {
  totalBytes: number;
  thresholdBytes: number;
  /** null where the platform has no pressure signal. */
  pressure: MemoryPressure | null;
}

/** The one verdict the icon and the warning share, so they never disagree. */
export function healthLevel(r: HealthReading): HealthLevel {
  if (r.pressure === 'critical') return 'critical';
  if (r.pressure === 'warn' || r.totalBytes >= r.thresholdBytes) return 'warn';
  return 'ok';
}

export interface TaskMemory {
  taskId: string;
  name: string;
  bytes: number;
}

/** A task by what it started, also one whose session doesn't run, or that is gone itself. */
export interface TaskLabel {
  taskId: string;
  /** Null for a deleted task, whose name went with it. */
  name: string | null;
  archived: boolean;
}

/** A task in the health icon's snapshot. */
export interface TaskHealth extends TaskLabel {
  /** Its session's whole tree; null when none runs, and what the task left is all there is. */
  bytes: number | null;
  /** What `isLeftRunning` picks out of the processes it started, heaviest first. */
  leftRunning: TaskProcess[];
}

/**
 * The machine's physical memory and how much of it is still available to
 * apps, as the OS counts it: macOS free + file cache + purgeable pages (what
 * Activity Monitor's physical memory leaves after Memory Used), Linux
 * `MemAvailable`, Windows available physical memory (free + standby).
 */
export interface MachineMemory {
  totalBytes: number;
  availableBytes: number;
}

/** One point of the popover's timeline: Dash's total at a sample. */
export interface HealthPoint {
  at: number;
  totalBytes: number;
}

/** How far back main keeps the timeline (and the popover draws it). */
export const HEALTH_HISTORY_MS = 2 * 60 * 60_000;

/** How often main samples while the health popover is open (`setLive`). */
export const LIVE_SAMPLE_MS = 5_000;

/** The timeline's points at most: one per live sample over the window. */
export const HEALTH_HISTORY_POINTS = HEALTH_HISTORY_MS / LIVE_SAMPLE_MS;

/**
 * The health popover's timeline: a fixed-size ring of the newest points,
 * read back oldest first and only those within `maxAgeMs` of the newest.
 * Main keeps one, so a reloaded renderer still draws the last two hours; the
 * renderer keeps its copy in another (`systemHealthStore`). Its memory is
 * capped by `capacity`, whatever the cadence.
 */
export class HealthHistory {
  private readonly ring: (HealthPoint | undefined)[];
  /** Where the next point goes. */
  private head = 0;
  private size = 0;

  constructor(
    private readonly capacity: number,
    private readonly maxAgeMs: number,
  ) {
    if (!Number.isInteger(capacity) || capacity < 1) throw new Error('capacity must be ≥ 1');
    this.ring = new Array<HealthPoint | undefined>(capacity);
  }

  /**
   * Add `point` at the newest end. One at the newest's time is a repeat and
   * ignored; one before it means the clock went back (an NTP step, a
   * time-zone fix), and the timeline starts again from it rather than freeze
   * until the clock catches up.
   */
  push(point: HealthPoint): void {
    const newest =
      this.size > 0 ? this.ring[(this.head - 1 + this.capacity) % this.capacity] : undefined;
    if (newest && point.at === newest.at) return;
    if (newest && point.at < newest.at) {
      this.ring.fill(undefined);
      this.head = 0;
      this.size = 0;
    }
    this.ring[this.head] = point;
    this.head = (this.head + 1) % this.capacity;
    this.size = Math.min(this.size + 1, this.capacity);
  }

  /** Oldest first, none older than `maxAgeMs` before `now` (the newest
   *  point's time by default). */
  points(now?: number): HealthPoint[] {
    const out: HealthPoint[] = [];
    const start = (this.head - this.size + this.capacity) % this.capacity;
    for (let i = 0; i < this.size; i++) {
      const p = this.ring[(start + i) % this.capacity];
      if (p) out.push(p);
    }
    const newest = now ?? out[out.length - 1]?.at ?? 0;
    const from = out.findIndex((p) => newest - p.at <= this.maxAgeMs);
    return from === -1 ? [] : out.slice(from);
  }
}

/** One sample for the health icon and its popover, sent on every sample while
 *  the icon is on (`systemHealth:snapshot`). */
export interface SystemHealthSnapshot extends HealthReading {
  level: HealthLevel;
  /** Every live task session, heaviest first, then the tasks that only left something running. */
  tasks: TaskHealth[];
  /** How many Claude Code config folders never told their sessions: the tasks in them are missing from `tasks`. */
  unlistedHomes: number;
  /** null where it couldn't be read. */
  machine: MachineMemory | null;
  /** When it was taken (ms). */
  sampledAt: number;
}

/** The program a process runs, to call it by. */
export interface Program {
  /** Its file's name, or the app's (`Docker`). */
  name: string;
  /** An installed macOS app. */
  isApp: boolean;
}

/** One thing a task's session started, with everything under it: a direct child of the
 *  session's process, or what runs on its own since (`detached`). */
export interface TaskProcess {
  /** The topmost process's pid. */
  pid: number;
  /** When it started (ms): with the pid, which process it is. */
  startedAt: number;
  /** The command line of the first program below its shells, down the heaviest branch:
   *  secrets masked, cut to 200 characters. */
  command: string;
  /** That program. */
  program: Program;
  /** How long ago the topmost process started, which says nothing of how long it has been
   *  `detached`. */
  ageSec: number;
  /** The whole subtree's memory. */
  memoryBytes: number;
  processCount: number;
  /** The TCP ports the whole subtree listens on, lowest first. Asked for as the popover opens and
   *  by `dashctl system get`; empty in every other reading. */
  ports: number[];
  /** How many of them Stop ends: it spares Claude Code's own, and what leads a kernel session. */
  endCount: number;
  /** No session is above it any more: the command that started it ended, or the session did. Not
   *  in the task's memory. A session restarted in place may still be using it, as it goes on
   *  waiting for the background commands it had. */
  detached: boolean;
  /** Worth a line of its own (`isLeftRunning`). */
  leftRunning: boolean;
}

const LEFT_RUNNING_MIN_AGE_SEC = 60 * 60;
const LEFT_RUNNING_MIN_BYTES = BYTES_PER_GB;
/** Past what a command leaves behind for a moment as it ends. */
const DETACHED_MIN_AGE_SEC = 10 * 60;

/** Whether a process is worth showing by itself. Under a session by both age and size: MCP and
 *  language servers run as long as their session and cost little, and a build is heavy but soon
 *  over. One that runs on its own shows by age alone, whatever it holds. */
export function isLeftRunning(
  p: Pick<TaskProcess, 'ageSec' | 'memoryBytes' | 'detached'>,
): boolean {
  if (p.detached) return p.ageSec >= DETACHED_MIN_AGE_SEC;
  return p.ageSec >= LEFT_RUNNING_MIN_AGE_SEC && p.memoryBytes >= LEFT_RUNNING_MIN_BYTES;
}

/** What came of asking to stop a process a task started. */
export type StopProcessOutcome =
  /** `apart`: what it had started that Dash doesn't end and that still runs. */
  | { kind: 'stopped'; apart: LeftApart[] }
  /** An app that was asked to quit hasn't, and what else goes on. */
  | { kind: 'still-running'; left: LeftBehind }
  /** What has a window of its own on Windows, where no signal asks it to quit. */
  | { kind: 'window-open'; left: LeftBehind }
  | { kind: 'already-ended' }
  | { kind: 'no-session' };

/** A process a task started that Dash left running. */
export interface LeftApart {
  pid: number;
  /** Its command line, secrets masked. */
  command: string;
}

/** What a task may have left running: archived, deleted, or one thing it ran stopped. */
export interface LeftBehind {
  /** Those known to; none when Dash could not tell which. */
  processes: LeftApart[];
  /** Why they still run, in sentences that follow their names (`leftText`). */
  reason: string;
}

/** Why processes go on: `unended` ones Dash could not end, `open` apps it only asks,
 *  `windowed` ones it can't ask, `apart` ones it doesn't end. No advice to
 *  end an `apart` one: it can be what another task's session runs under. An `alone` one the person
 *  can stop, where Dash still shows it. */
export function whyLeft({
  unended,
  open = [],
  windowed = [],
  apart,
  alone = [],
  checked = true,
}: {
  unended: readonly LeftApart[];
  open?: readonly LeftApart[];
  windowed?: readonly LeftApart[];
  apart: readonly LeftApart[];
  /** What had been running on its own before (`TaskProcess.detached`). */
  alone?: readonly LeftApart[];
  /** Whether Dash could look for them, and so tried to end any. */
  checked?: boolean;
}): string {
  const mixed =
    [unended, open, windowed, apart, alone].filter((some) => some.length > 0).length > 1;
  const pids = (some: readonly LeftApart[]) =>
    `${some.length > 1 ? 'pids' : 'pid'} ${some.map((p) => p.pid).join(', ')}`;
  const said: string[] = [];
  if (checked && unended.length > 0) {
    said.push(`Dash could not end ${mixed ? pids(unended) : unended.length > 1 ? 'them' : 'it'}.`);
  }
  if (open.length > 0) {
    const many = open.length > 1;
    const who = mixed ? pids(open).replace('p', 'P') : many ? 'They' : 'It';
    said.push(
      `${who} ${many ? 'were' : 'was'} asked to quit and ${many ? 'are' : 'is'} still running.`,
    );
  }
  if (windowed.length > 0) {
    const many = windowed.length > 1;
    const who = mixed ? pids(windowed).replace('p', 'P') : many ? 'They' : 'It';
    said.push(`${who} ${many ? 'have windows' : 'has a window'} open, which only you can close.`);
  }
  if (apart.length > 0) {
    const many = apart.length > 1;
    const who = mixed ? pids(apart).replace('p', 'P') : many ? 'They' : 'It';
    said.push(
      many
        ? `${who} run in their own sessions and may be other Claude Code sessions.`
        : `${who} runs in its own session and may be another Claude Code session.`,
    );
  }
  if (alone.length > 0) {
    const many = alone.length > 1;
    const who = mixed ? pids(alone).replace('p', 'P') : many ? 'They' : 'It';
    said.push(
      `${who} ${many ? 'run on their' : 'runs on its'} own: stop ${many ? 'them' : 'it'} in System health.`,
    );
  }
  if (!checked) said.push('Dash could not check what still runs.');
  return said.join(' ');
}

/** With `TOAST_NAMES`, what lets one process and why it runs fit in a toast's three lines. */
export const TOAST_COMMAND_CHARS = 32;
const TOAST_NAMES = 2;

const cut = (text: string, chars: number): string =>
  text.length > chars ? `${text.slice(0, chars - 1).trimEnd()}…` : text;

/** What was left and why, what was left first: each command (to `commandChars`) and pid. */
export function leftText(
  { processes, reason }: LeftBehind,
  { commandChars = Infinity, most = Infinity }: { commandChars?: number; most?: number } = {},
): string {
  if (processes.length === 0) return reason;
  const named = processes
    .slice(0, most)
    .map(({ pid, command }) => `${cut(command, commandChars)} (pid ${pid})`)
    .join(', ');
  const more = processes.length - most;
  return `${named}${more > 0 ? ` and ${more} more` : ''}. ${reason}`;
}

/** `leftText` for a toast, and the whole of it for the toast's tooltip. */
export function leftToast(left: LeftBehind): { description: string; whole: string } {
  return {
    description: leftText(left, { commandChars: TOAST_COMMAND_CHARS, most: TOAST_NAMES }),
    whole: leftText(left),
  };
}

/** The same with the task's name before the command. */
const TOAST_TASK_CHARS = 16;
const TOAST_TASK_COMMAND_CHARS = 42;

/** `leftToast` for the tasks of one project: each process by its task. */
export function leftByTaskToast(tasks: readonly { name: string; left: LeftBehind }[]): {
  description: string;
  whole: string;
} {
  const named = tasks.flatMap(({ name, left }) =>
    left.processes.map((p) => ({ ...p, command: `${cut(name, TOAST_TASK_CHARS)}: ${p.command}` })),
  );
  const reasons = tasks.map(({ name, left }) =>
    tasks.length > 1 || named.length === 0 ? `${name}: ${left.reason}` : left.reason,
  );
  return {
    description: leftText(
      { processes: named, reason: reasons.join(' ') },
      { commandChars: TOAST_TASK_COMMAND_CHARS, most: TOAST_NAMES },
    ),
    whole: tasks.map(({ name, left }) => `${name}: ${leftText(left)}`).join(' '),
  };
}

export interface TaskUsage extends TaskLabel {
  /** The session's whole tree: what the health popover shows for the task. Null when none runs. */
  memoryBytes: number | null;
  /** Everything the task started that still runs, heaviest first. */
  processes: TaskProcess[];
}

/** One reading of the machine and of each task's process tree (`dashctl system`). */
export interface SystemReport {
  sampledAt: number;
  metric: MemoryMetric;
  machine: MachineMemory | null;
  pressure: MemoryPressure | null;
  /** Dash and every session together, with the warning's threshold and verdict. */
  dashBytes: number;
  thresholdBytes: number;
  level: HealthLevel;
  /** Logical cores, and the 1, 5 and 15 minute load averages (`os.loadavg()`). */
  cpu: { cores: number; load: [number, number, number] };
  /** Every live task session, heaviest first, then the tasks that only left something running. */
  tasks: TaskUsage[];
  /** How many Claude Code config folders never told their sessions: the tasks in them are missing from `tasks`. */
  unlistedHomes: number;
}

/** One warning: main crossed the threshold, or the OS said memory is tight. */
export interface MemoryAlert {
  reason: 'threshold' | 'pressure';
  /** Dash's processes plus every task session's process tree. */
  totalBytes: number;
  thresholdBytes: number;
  pressure: MemoryPressure | null;
  /** The heaviest task sessions, largest first (at most three). */
  topTasks: TaskMemory[];
}

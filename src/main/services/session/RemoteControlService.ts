import { databaseService, type TaskRemoteControl } from '@main/db';
import {
  homeOf,
  hookServer,
  liveSessions,
  readRemoteControlDefault,
  sessionTranscriptPath,
} from '@main/services/claude';
import { telemetryService } from '@main/services/telemetry';
import { isAppFocused } from '@main/utils/appWindow';
import { broadcast } from '@main/utils/broadcast';
import { mayBeLinked, type RemoteControlState } from '@shared/pty';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { readRemoteControlLog, type RemoteControlLog } from '@main/claudeContract/remoteControlLog';
import {
  CONNECT_MS,
  judgeRemoteControl,
  restoredAs,
  type RemoteControlFacts,
  type RemoteControlNews,
} from './remoteControlVerdict';

const ENABLE_TIMEOUT = 15_000;

/** What remote control asks of the sessions (TaskSessionService connects them). */
interface RemoteControlPorts {
  /** Rewrite the task's settings file, which its job reads at every start,
   *  Dash's or not. False when it wasn't written. */
  refreshSettings(taskId: string): boolean;
  /** Read the supervisor's listing now; `update` hears it. */
  relist(): Promise<unknown>;
}

/** Until connected. */
const NO_PORTS: RemoteControlPorts = { refreshSettings: () => true, relist: async () => {} };

/** A task's job as a listing, or a start, finds it. */
export interface JobLink {
  taskId: string;
  jobId: string;
  /** The link its state names; null for none, undefined when the state can't say. */
  url: string | null | undefined;
  /** When the job was made, epoch ms: what its conversation says from before is another job's. */
  createdAt: number | null;
}

/** What Dash knows of one process of a task's job. */
interface Seen {
  /** When it took the session on, by Claude Code's registry; null when that doesn't say. */
  startedAt: number | null;
  firstSeenAt: number;
  log: RemoteControlLog | null;
  /** Dash saw it linked. */
  linked: boolean;
  /** Dash saw its job's state name no link while it ran. */
  sawNoLink: boolean;
  /** Dash saw the session linked, in this process or one before, and nothing says it went. */
  hadLink: boolean;
  /** Since when a link is gone, or back, with no word why (epoch ms). */
  unexplainedAt: number | null;
  /** The person was told it came back unasked. */
  toldReturned: boolean;
  /** Since when its job's state can't be read, or names a link Dash can't (epoch ms). */
  unreadableAt: number | null;
  /** That has lasted: whether it is linked can't be told. */
  isUnknown: boolean;
}

/** Remote control as the control API tells it: what was asked apart from what is so. */
export interface RemoteControlStatus {
  /** Whether the task's sessions start with it on; null with no choice made, which
   *  leaves it to the person's Claude Code default. */
  wanted: boolean | null;
  /**
   * `on`: the job names a link, and its process put it there, said it connected, or let
   * its first minute pass without a word that it hadn't. `connecting`: it started, or was asked,
   * within the last minute, or since Dash could last list the sessions. `unknown`: the
   * job's state can't be read, so it may be reachable or not.
   */
  state: 'on' | 'connecting' | 'off' | 'unknown';
  /** The session's claude.ai link, while `on`. */
  url: string | null;
}

interface Look extends JobLink {
  startedAt: number | null;
  seen: Seen;
  /** Whether the person's Claude Code turns it on everywhere; read only for a first link. */
  byDefault: boolean;
}

/**
 * Remote control per task. A link belongs to one job; that the person wants it
 * is the task's (`remote_control` in its row), so every later job starts with
 * it on. Claude Code names the link in the job's `state.json` however it was
 * turned on, and in the transcript why it went; `judgeRemoteControl` reads the
 * two together on every listing.
 * @internal exported for its tests; the app uses `remoteControlService`.
 */
export class RemoteControlService {
  private ports = NO_PORTS;
  private states = new Map<string, RemoteControlState>();
  private seen = new Map<string, Seen>();
  /** Tasks whose settings file still says what the person wanted before. */
  private staleSettings = new Set<string>();
  /** Tasks whose job is starting with it on, and may still connect. */
  private connecting = new Set<string>();
  /** Tasks started with it on whose process hasn't said how it came back: since
   *  when (epoch ms), and whether it was lost already. */
  private restoring = new Map<string, { since: number; wasLost: boolean }>();
  /** Tasks it was asked for that have had no link since: a start has none to bring back. */
  private newlyAsked = new Set<string>();
  /** Per task, the timer until the link of a typed `/rc` is missed. */
  private enabling = new Map<string, ReturnType<typeof setTimeout>>();
  private relist: { timer: ReturnType<typeof setTimeout>; at: number } | null = null;

  connect(ports: RemoteControlPorts): void {
    this.ports = ports;
  }

  /**
   * Whether the task's next job starts with remote control: undefined with no
   * choice made here, which leaves it to the person's Claude Code default.
   */
  isWanted(taskId: string): boolean | undefined {
    const choice = databaseService.getTaskRemoteControl(taskId);
    return choice === null || choice === 'default' ? undefined : choice !== 'off';
  }

  /** The task's live link. */
  linkOf(taskId: string): string | null {
    return this.states.get(taskId)?.url ?? null;
  }

  /** What was asked for the task, and what its session has. */
  statusOf(taskId: string): RemoteControlStatus {
    const wanted = this.isWanted(taskId) ?? null;
    const url = this.linkOf(taskId);
    if (url) return { wanted, state: 'on', url };
    if (wanted !== false && this.isAwaited(taskId)) return { wanted, state: 'connecting', url };
    return { wanted, state: this.seen.get(taskId)?.isUnknown ? 'unknown' : 'off', url };
  }

  /** Whether the task's session is linked, or was and may still be. */
  mayBeLinked(taskId: string): boolean {
    return mayBeLinked(this.states.get(taskId));
  }

  /** Whether a link is on its way: its job is connecting, or `/rc` was just typed. */
  isAwaited(taskId: string): boolean {
    return this.enabling.has(taskId) || this.connecting.has(taskId);
  }

  /** Whether `/rc` was just typed: the link it brings turns remote control on. */
  isExpected(taskId: string): boolean {
    return this.enabling.has(taskId);
  }

  /** The person asks for a link that is on its way: they hear of it if it doesn't come. */
  askAgain(taskId: string): void {
    if (databaseService.getTaskRemoteControl(taskId) === 'lost') this.choose(taskId, 'on');
  }

  /** Dash is starting a job for the task, which connects by itself when it is wanted. */
  starting(taskId: string): void {
    if (!this.isWanted(taskId)) return;
    this.connecting.add(taskId);
    if (this.newlyAsked.has(taskId)) {
      this.restoring.delete(taskId);
      return;
    }
    // A start before this one that hasn't settled knows of a loss `askAgain` has since cleared.
    const wasLost =
      databaseService.getTaskRemoteControl(taskId) === 'lost' ||
      this.restoring.get(taskId)?.wasLost === true;
    this.restoring.set(taskId, { since: Date.now(), wasLost });
  }

  /** That start left the task no job, so nothing of it will connect. */
  startFailed(taskId: string): void {
    this.connecting.delete(taskId);
  }

  /**
   * Dash typed `/rc` into the task's session: its link should follow. None in
   * time means Claude Code refused (no plan, signed out) or no longer records
   * it where Dash reads it, which only a drift report can tell apart.
   */
  expectLink(taskId: string): void {
    clearTimeout(this.enabling.get(taskId));
    this.enabling.set(
      taskId,
      setTimeout(() => {
        this.enabling.delete(taskId);
        this.show(taskId, this.stateWith(taskId, null));
        reportFindings(
          'remote-control',
          [{ kind: 'missing-field', path: 'bridgeSessionId' }],
          claudeVersionFor(taskId),
        );
      }, ENABLE_TIMEOUT),
    );
    this.show(taskId, this.stateWith(taskId, this.linkOf(taskId)));
  }

  /**
   * Store whether the task's sessions start with it on. Only while no session of
   * the task has a link: a live one is the session's to disconnect, and what its
   * transcript says of it would be stored over this.
   */
  want(taskId: string, wanted: boolean): void {
    if (wanted) this.newlyAsked.add(taskId);
    else this.newlyAsked.delete(taskId);
    this.stopExpecting(taskId);
    // What was seen of a job that is gone says nothing of the next.
    if (!databaseService.getTask(taskId)?.jobId) this.seen.delete(taskId);
    this.choose(taskId, wanted ? 'on' : 'off');
    this.show(taskId, this.stateWith(taskId, null));
  }

  /**
   * Read what the jobs' transcripts say, for `update` to judge. `earlier` takes
   * in what the job's earlier processes wrote, for one that isn't running.
   */
  async look(jobs: readonly JobLink[], { earlier = false } = {}): Promise<Look[]> {
    const choices = databaseService.getRemoteControlChoices();
    const liveOf = liveSessions();
    return Promise.all(
      jobs.map(async (job) => {
        const choice = choices.get(job.taskId) ?? null;
        const known = this.seen.get(job.taskId);
        const task = databaseService.getTask(job.taskId);
        const session = liveOf({ id: job.taskId, sessionHome: null, ...task, jobId: job.jobId });
        const startedAt = session?.startedAt ?? null;
        // Never had it, and names no link: no transcript to read.
        if (!choice && !job.url && !known?.linked) {
          // One that can't say is timed from when Dash first saw it.
          const seen = (job.url === undefined && known) || fresh(startedAt);
          return { ...job, startedAt: null, seen, byDefault: false };
        }
        const seen =
          known && known.startedAt === startedAt ? known : fresh(startedAt, known?.hadLink);
        const file =
          task &&
          sessionTranscriptPath({
            ...task,
            // Looked up already: the live session's id, which a /clear changed.
            jobId: null,
            sessionId: session?.sessionId ?? task.sessionId,
          });
        const since = startedAt ?? (earlier ? (job.createdAt ?? 0) : seen.firstSeenAt);
        const log = file ? await readRemoteControlLog(file, seen.log, since) : seen.log;
        const byDefault =
          !choice &&
          !!job.url &&
          !!task &&
          (await readRemoteControlDefault(homeOf(task.id), task.path));
        // What the transcript says of its end holds, whatever the state can't say.
        const last = log?.event?.kind;
        const isEnded = job.url === undefined && (last === 'disconnected' || last === 'lost');
        const url = isEnded ? null : job.url;
        return { ...job, url, startedAt, seen: { ...seen, log }, byDefault };
      }),
    );
  }

  /**
   * Take one listing: `looks` holds the tasks whose job is running; a task in
   * `unsettled` (one the listing can't speak for) keeps what it had; any other
   * isn't running, and has no link.
   */
  update(looks: readonly Look[], unsettled: ReadonlySet<string>): void {
    const links = new Map(looks.map((look) => [look.taskId, this.judge(look)]));
    const choices = databaseService.getRemoteControlChoices();
    const known = [this.states, this.seen, links, choices].flatMap((map) => [...map.keys()]);
    for (const taskId of new Set(known)) {
      if (unsettled.has(taskId)) continue;
      if (!links.has(taskId)) {
        this.seen.delete(taskId);
        // With no job on its row, a start may still be dispatching one, which no listing shows.
        if (databaseService.getTask(taskId)?.jobId) this.connecting.delete(taskId);
        this.stopExpecting(taskId);
      }
      this.show(taskId, this.stateWith(taskId, links.get(taskId) ?? null));
    }
    for (const taskId of this.staleSettings) {
      // Without a job there is no file to mend: the next start writes it.
      if (databaseService.getTask(taskId)?.jobId) this.writeSettings(taskId);
      else this.staleSettings.delete(taskId);
    }
  }

  /**
   * Take the job as it is, running or not, before a start or a restart acts on
   * it. Nothing explains it later, so a link gone with no word why counts at
   * once; one that is back unasked is the next job's to tell.
   */
  async settle(job: JobLink): Promise<void> {
    const [look] = await this.look([job], { earlier: true });
    const { taskId, url, startedAt, seen } = look!;
    if (url === undefined) return;
    // A job that isn't running keeps the link it had, whatever an earlier process
    // wrote, but for the person ending it from another device.
    const event = seen.log?.event ?? null;
    const past = startedAt === null && url !== null && event?.kind !== 'disconnected';
    const verdict = judgeRemoteControl({
      ...this.factsOf(look!, url),
      event: past ? null : event,
      unexplainedMs: Infinity,
    });
    if (verdict.choice) this.choose(taskId, verdict.choice);
    if (verdict.news && verdict.news.kind !== 'returned') this.tell(taskId, verdict.news);
  }

  /** Judge one look and store what it says; the task's live link, or null. */
  private judge(look: Look): string | null {
    const { taskId, seen, url } = look;
    if (url === undefined) return this.judgeUnreadable(look);
    const facts = this.factsOf(look, url);
    const verdict = judgeRemoteControl(facts);
    this.countRestored(look, restoredAs(facts, verdict));
    seen.unreadableAt = null;
    seen.isUnknown = false;
    seen.linked ||= verdict.link !== null;
    // Not settled yet, it may still be what it was.
    seen.hadLink = verdict.link !== null || (verdict.recheckMs !== undefined && seen.hadLink);
    // Only of a process the registry names: the next one is told from it by that.
    seen.sawNoLink ||= url === null && seen.startedAt !== null;
    if (verdict.link) this.newlyAsked.delete(taskId);
    seen.unexplainedAt = verdict.unexplained ? (seen.unexplainedAt ?? Date.now()) : null;
    if (verdict.connecting) this.connecting.add(taskId);
    else this.connecting.delete(taskId);
    if (verdict.recheckMs !== undefined) this.relistIn(verdict.recheckMs);
    if (verdict.choice) this.choose(taskId, verdict.choice);
    if (verdict.news && !(verdict.news.kind === 'returned' && seen.toldReturned)) {
      seen.toldReturned ||= verdict.news.kind === 'returned';
      this.tell(taskId, verdict.news);
    }
    this.seen.set(taskId, seen);
    return verdict.link;
  }

  /**
   * The job's state can't say. A link this process had holds for a minute, as the
   * file may be mid-write; a process Dash saw no link of has its first minute to
   * connect. After that, nothing can be said until the state reads again.
   */
  private judgeUnreadable({ taskId, startedAt, seen }: Look): string | null {
    const now = Date.now();
    seen.unreadableAt ??= now;
    const since = seen.linked ? seen.unreadableAt : (startedAt ?? seen.firstSeenAt);
    const leftMs = CONNECT_MS - (now - since);
    seen.isUnknown = leftMs <= 0;
    if (seen.isUnknown) this.connecting.delete(taskId);
    else {
      if (!seen.linked && this.isWanted(taskId)) this.connecting.add(taskId);
      this.relistIn(leftMs);
    }
    this.seen.set(taskId, seen);
    return seen.linked && !seen.isUnknown ? this.linkOf(taskId) : null;
  }

  /** Count how a started task's remote control came back, once, from the new process's own look. */
  private countRestored(look: Look, outcome: ReturnType<typeof restoredAs>): void {
    const restoring = this.restoring.get(look.taskId);
    if (!outcome || !restoring) return;
    // The process before may still run as the next one is asked for.
    if ((look.startedAt ?? look.seen.firstSeenAt) < restoring.since) return;
    this.restoring.delete(look.taskId);
    // One loss, however many starts it lasts.
    if (outcome === 'lost' && restoring.wasLost) return;
    telemetryService.capture('remote_control_restored', { outcome });
  }

  private factsOf(look: Look, url: string | null): RemoteControlFacts {
    const { seen } = look;
    const now = Date.now();
    return {
      choice: databaseService.getTaskRemoteControl(look.taskId),
      url,
      event: seen.log?.event ?? null,
      wasLinked: seen.linked || seen.log?.connected === true,
      isOwnLink: seen.sawNoLink,
      byDefault: look.byDefault,
      runningMs: now - (look.startedAt ?? seen.firstSeenAt),
      unexplainedMs: seen.unexplainedAt === null ? 0 : now - seen.unexplainedAt,
    };
  }

  private choose(taskId: string, choice: TaskRemoteControl): void {
    const before = this.isWanted(taskId);
    databaseService.setTaskRemoteControl(taskId, choice);
    // At once: the supervisor can restart the job by itself, on the file as it is.
    if (this.isWanted(taskId) !== before) this.writeSettings(taskId);
  }

  private writeSettings(taskId: string): void {
    if (this.ports.refreshSettings(taskId)) this.staleSettings.delete(taskId);
    else this.staleSettings.add(taskId);
  }

  /** A toast in Dash, which waits for its focus, and a desktop notification while it is behind. */
  private tell(taskId: string, news: RemoteControlNews): void {
    const task = databaseService.getTask(taskId);
    if (!task) return;
    const { title, description } = wording(task.name, news);
    broadcast('pty:remoteControlNotice', { taskId, projectId: task.projectId, title, description });
    if (!isAppFocused()) hookServer.showDesktopNotification(taskId, `${title}. ${description}`);
  }

  /** Look again in `ms`: polls are minutes apart with no window on screen. */
  private relistIn(ms: number): void {
    const at = Date.now() + ms;
    if (this.relist && this.relist.at <= at) return;
    if (this.relist) clearTimeout(this.relist.timer);
    const timer = setTimeout(() => {
      this.relist = null;
      void this.ports.relist();
    }, ms);
    this.relist = { timer, at };
  }

  getAllStates(): Record<string, RemoteControlState> {
    return Object.fromEntries(this.states);
  }

  /** What Dash shows of the task with this link, or none. */
  private stateWith(taskId: string, url: string | null): RemoteControlState | null {
    if (url) return { url };
    if (this.enabling.has(taskId)) return { url, connecting: true };
    const seen = this.seen.get(taskId);
    if (seen?.isUnknown && seen.hadLink) return { url, unknown: true };
    return this.isWanted(taskId) ? { url } : null;
  }

  private stopExpecting(taskId: string): void {
    clearTimeout(this.enabling.get(taskId));
    this.enabling.delete(taskId);
  }

  private show(taskId: string, state: RemoteControlState | null): void {
    const before = this.states.get(taskId);
    if (state?.url) this.stopExpecting(taskId);
    const same =
      before?.url === state?.url &&
      before?.connecting === state?.connecting &&
      before?.unknown === state?.unknown;
    if (same && !before === !state) return;
    if (state) this.states.set(taskId, state);
    else this.states.delete(taskId);
    broadcast('pty:remoteControlChanged', { ptyId: taskId, state });
  }
}

function fresh(startedAt: number | null, hadLink = false): Seen {
  return {
    startedAt,
    firstSeenAt: Date.now(),
    log: null,
    linked: false,
    sawNoLink: false,
    hadLink,
    unexplainedAt: null,
    toldReturned: false,
    unreadableAt: null,
    isUnknown: false,
  };
}

function wording(name: string, news: RemoteControlNews): { title: string; description: string } {
  switch (news.kind) {
    case 'lost':
      return {
        title: `Remote control went off in ${name}`,
        description: `${news.reason} Turn it on again from the task's menu.`,
      };
    case 'missed':
      return {
        title: `Remote control didn't connect in ${name}`,
        description: `${news.reason ?? 'Its session started without a link.'} Turn it on from the task's menu.`,
      };
    case 'gone':
      return {
        title: `Remote control went off in ${name}`,
        description:
          "Claude Code doesn't say why, so it stays off. Turn it on again from the task's menu.",
      };
    case 'returned':
      return {
        title: `Remote control is on again in ${name}`,
        description:
          "Claude Code reconnected it as the session started. Turn it off from the task's menu.",
      };
  }
}

export const remoteControlService = new RemoteControlService();

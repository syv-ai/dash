import { databaseService } from '@main/db';
import { mainWindow, notifyDesktop } from '@main/utils/appWindow';
import { broadcast, sendTo } from '@main/utils/broadcast';
import type { RemoteControlState } from '@shared/pty';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';

const ENABLE_TIMEOUT = 15_000;
/** How long a replacement job has to name its link: it takes a few seconds, more under load. */
const RETURN_TIMEOUT = 60_000;

/** What remote control asks of the sessions (TaskSessionService connects them). */
interface RemoteControlPorts {
  /** Rewrite the task's settings file, which its job reads at every start, Dash's or not. */
  refreshSettings(taskId: string): void;
  /** Read the supervisor's listing now; `update` hears it. */
  relist(): Promise<unknown>;
}

/** Until connected. */
const NO_PORTS: RemoteControlPorts = { refreshSettings: () => {}, relist: async () => {} };

/**
 * Which tasks' sessions are reachable through remote control, keyed by task.
 * Claude Code records the bridge in the job's `state.json` however it was
 * turned on (Dash's `/rc`, a command typed or picked from the slash menu, the
 * phone), so SupervisorService reads it from there on every listing.
 *
 * The link belongs to one job; that the person wants it is the task's
 * (`remote_control` in its row), so every later job starts with it on. Only a
 * link taken out of the job's state turns it off: that is the person
 * disconnecting. A job that ends, sleeps or is replaced says nothing of it.
 * @internal exported for its tests; the app uses `remoteControlService`.
 */
export class RemoteControlService {
  private ports = NO_PORTS;
  private states = new Map<string, RemoteControlState>();
  /** Tasks the last listing showed running with no link. */
  private unlinked = new Set<string>();
  /** Per task, the timer until a link it should get is missed. */
  private awaiting = new Map<string, ReturnType<typeof setTimeout>>();

  connect(ports: RemoteControlPorts): void {
    this.ports = ports;
  }

  /**
   * Whether the task's next job starts with remote control: undefined when the
   * person never had it on here, which leaves it to their own Claude Code default.
   */
  isWanted(taskId: string): boolean | undefined {
    const choice = databaseService.getTaskRemoteControl(taskId);
    return choice === null ? undefined : choice !== 'off';
  }

  /**
   * Dash typed `/rc` into the task's session: its link should follow. None in
   * time means Claude Code refused (no plan, signed out) or no longer records
   * it where Dash reads it, which only a drift report can tell apart.
   */
  expectLink(taskId: string): void {
    this.awaitLink(taskId, ENABLE_TIMEOUT, () => {
      if (this.states.has(taskId)) return;
      reportFindings(
        'remote-control',
        [{ kind: 'missing-field', path: 'bridgeSessionId' }],
        claudeVersionFor(taskId),
      );
    });
  }

  /**
   * A new job is about to take the task's last one's place. Called before its
   * dispatch: a listing can show the job, still without a link, before the
   * dispatch answers, and that must not read as the person turning it off.
   */
  jobReplaced(taskId: string): void {
    this.stopAwaiting(taskId);
    if (databaseService.getTaskRemoteControl(taskId) === 'on') {
      databaseService.setTaskRemoteControl(taskId, 'returning');
    }
  }

  /** The task's job was started or woken: tell the person if remote control was on and doesn't come back. */
  expectReturn(taskId: string): void {
    if (databaseService.getTaskRemoteControl(taskId) !== 'returning') return;
    this.awaitLink(taskId, RETURN_TIMEOUT, () => void this.checkReturned(taskId));
  }

  private async checkReturned(taskId: string): Promise<void> {
    // Dash polls rarely with no window on screen, so the link may be there unseen.
    await this.ports.relist();
    // Asleep or gone by now, or replaced again, which waits for its own link.
    if (!this.unlinked.has(taskId) || this.awaiting.has(taskId)) return;
    const task = databaseService.getTask(taskId);
    if (!task || databaseService.getTaskRemoteControl(taskId) !== 'returning') return;
    notifyDesktop({
      title: 'Remote control is off',
      body: `It didn't come back when ${task.name} restarted. Turn it on again from the task's menu.`,
      onClick: () => {
        const win = mainWindow();
        if (win) sendTo(win, 'app:focusTask', { taskId, projectId: task.projectId });
      },
    });
  }

  /**
   * Every task's link from one listing: `links` holds the tasks whose job is
   * running, null for one that names no bridge; a task in `unsettled` (one the
   * listing can't speak for) keeps what it had; any other isn't running, and
   * has no link.
   */
  update(links: ReadonlyMap<string, string | null>, unsettled: ReadonlySet<string>): void {
    for (const taskId of this.states.keys()) {
      if (!links.get(taskId) && !unsettled.has(taskId)) {
        this.states.delete(taskId);
        this.emit(taskId, null);
      }
    }
    this.unlinked.clear();
    for (const [taskId, url] of links) {
      this.noteChoice(taskId, url !== null);
      if (url === null) {
        this.unlinked.add(taskId);
        continue;
      }
      this.stopAwaiting(taskId);
      if (this.states.get(taskId)?.url === url) continue;
      const state: RemoteControlState = { url };
      this.states.set(taskId, state);
      this.emit(taskId, state);
    }
  }

  /**
   * What the link of the task's job, there or not, says the person wants. A
   * job that stopped keeps the link it had, so its state says so too.
   */
  noteChoice(taskId: string, linked: boolean): void {
    const choice = databaseService.getTaskRemoteControl(taskId);
    const next = linked ? 'on' : choice === 'on' ? 'off' : choice;
    if (next === null || next === choice) return;
    databaseService.setTaskRemoteControl(taskId, next);
    // At once: the supervisor can restart the job by itself, on the file as it is.
    this.ports.refreshSettings(taskId);
  }

  getAllStates(): Record<string, RemoteControlState> {
    return Object.fromEntries(this.states);
  }

  private awaitLink(taskId: string, ms: number, onMissed: () => void): void {
    this.stopAwaiting(taskId);
    this.awaiting.set(
      taskId,
      setTimeout(() => {
        this.awaiting.delete(taskId);
        onMissed();
      }, ms),
    );
  }

  private stopAwaiting(taskId: string): void {
    clearTimeout(this.awaiting.get(taskId));
    this.awaiting.delete(taskId);
  }

  private emit(taskId: string, state: RemoteControlState | null): void {
    broadcast('pty:remoteControlChanged', { ptyId: taskId, state });
  }
}

export const remoteControlService = new RemoteControlService();

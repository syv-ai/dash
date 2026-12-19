import { broadcast } from '@main/utils/broadcast';
import type { RemoteControlState } from '@shared/pty';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';

const ENABLE_TIMEOUT = 15_000;

/**
 * Which tasks' sessions are reachable through remote control, keyed by task.
 * Claude Code records the bridge in the job's `state.json` however it was
 * turned on (Dash's `/rc`, a command typed or picked from the slash menu, the
 * phone), so SupervisorService reads it from there on every listing.
 * @internal exported for its tests; the app uses `remoteControlService`.
 */
export class RemoteControlService {
  private states = new Map<string, RemoteControlState>();
  private enabling = new Map<string, ReturnType<typeof setTimeout>>();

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
        if (this.states.has(taskId)) return;
        reportFindings(
          'remote-control',
          [{ kind: 'missing-field', path: 'bridgeSessionId' }],
          claudeVersionFor(taskId),
        );
      }, ENABLE_TIMEOUT),
    );
  }

  /**
   * Every task's link from one listing: `links` holds those whose running job
   * names a bridge; a task in `unsettled` (one the listing can't speak for)
   * keeps what it had; any other is off.
   */
  update(links: ReadonlyMap<string, string>, unsettled: ReadonlySet<string>): void {
    for (const taskId of this.states.keys()) {
      if (!links.has(taskId) && !unsettled.has(taskId)) {
        this.states.delete(taskId);
        this.emit(taskId, null);
      }
    }
    for (const [taskId, url] of links) {
      if (this.states.get(taskId)?.url === url) continue;
      const state: RemoteControlState = { url };
      this.states.set(taskId, state);
      this.emit(taskId, state);
      clearTimeout(this.enabling.get(taskId));
      this.enabling.delete(taskId);
    }
  }

  getAllStates(): Record<string, RemoteControlState> {
    return Object.fromEntries(this.states);
  }

  private emit(taskId: string, state: RemoteControlState | null): void {
    broadcast('pty:remoteControlChanged', { ptyId: taskId, state });
  }
}

export const remoteControlService = new RemoteControlService();

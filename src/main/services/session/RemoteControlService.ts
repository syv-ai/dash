import { broadcast } from '@main/utils/broadcast';
import type { RemoteControlState } from '@shared/pty';
import { claudeVersionFor } from '@main/claudeContract/claudeVersions';
import { reportFindings } from '@main/claudeContract/driftReporter';
import { isRemoteControlCommand, NO_TYPING, type Typing, typedLines } from './typedLine';

const MAX_BUFFER = 8 * 1024;
const WATCH_TIMEOUT = 15_000;

const URL_REGEX = /https:\/\/claude\.ai\/code\/[a-zA-Z0-9_-]+/;

// Strip ANSI escape sequences so they don't break URL matching.
// Control characters (ESC, BEL) are intentional here — they ARE the escape codes.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*[a-zA-Z]|\x1b\].*?(?:\x07|\x1b\\)/g;

interface Watcher {
  buffer: string;
  timer: ReturnType<typeof setTimeout>;
}

/** @internal exported for its tests; the app uses `remoteControlService`. */
export class RemoteControlService {
  private states = new Map<string, RemoteControlState>();
  private watchers = new Map<string, Watcher>();
  // Each agent PTY's prompt being typed (`typedLines`).
  private typing = new Map<string, Typing>();

  /** Watch a PTY's output for the link: after Dash's own enable, whose dialog
   *  waits on it, or (`byHand`) a command the person typed, which may have
   *  been refused, cancelled or mistyped, so its timeout says nothing. */
  startWatching(ptyId: string, { byHand = false }: { byHand?: boolean } = {}): void {
    // Clear any existing watcher
    this.stopWatching(ptyId);

    const timer = setTimeout(() => {
      if (byHand) {
        this.stopWatching(ptyId);
        return;
      }
      // `/remote-control` printed no claude.ai/code URL Dash recognises.
      reportFindings(
        'remote-control',
        [{ kind: 'unparseable-output', path: 'url' }],
        claudeVersionFor(ptyId),
      );
      this.stopWatching(ptyId);
      // Emit null state so the modal can show a timeout/error
      this.states.delete(ptyId);
      this.emit(ptyId, null);
    }, WATCH_TIMEOUT);

    this.watchers.set(ptyId, { buffer: '', timer });
  }

  /** Every write into an agent PTY: a `/remote-control` submitted by hand is
   *  watched for its link. Dash's own enable writes its `/rc` here too, already
   *  watched; a session that has its link is left as it is. */
  onPtyInput(ptyId: string, data: string): void {
    const { typing, submitted } = typedLines(this.typing.get(ptyId) ?? NO_TYPING, data);
    this.typing.set(ptyId, typing);
    if (!submitted.some(isRemoteControlCommand)) return;
    if (this.watchers.has(ptyId) || this.states.get(ptyId)?.active) return;
    this.startWatching(ptyId, { byHand: true });
  }

  onPtyData(ptyId: string, data: string): void {
    const watcher = this.watchers.get(ptyId);
    if (!watcher) return;

    watcher.buffer += data;
    // Trim buffer if it gets too large
    if (watcher.buffer.length > MAX_BUFFER) {
      watcher.buffer = watcher.buffer.slice(-MAX_BUFFER);
    }

    const clean = watcher.buffer.replace(ANSI_RE, '');
    const match = clean.match(URL_REGEX);
    if (match) {
      const url = match[0];
      const state: RemoteControlState = { url, active: true };
      this.states.set(ptyId, state);
      this.stopWatching(ptyId);
      this.emit(ptyId, state);
    }
  }

  unregister(ptyId: string): void {
    this.stopWatching(ptyId);
    this.typing.delete(ptyId);
    if (this.states.delete(ptyId)) {
      this.emit(ptyId, null);
    }
  }

  getState(ptyId: string): RemoteControlState | null {
    return this.states.get(ptyId) ?? null;
  }

  getAllStates(): Record<string, RemoteControlState> {
    const result: Record<string, RemoteControlState> = {};
    for (const [id, state] of this.states) {
      result[id] = state;
    }
    return result;
  }

  private stopWatching(ptyId: string): void {
    const watcher = this.watchers.get(ptyId);
    if (watcher) {
      clearTimeout(watcher.timer);
      this.watchers.delete(ptyId);
    }
  }

  private emit(ptyId: string, state: RemoteControlState | null): void {
    broadcast('pty:remoteControlChanged', { ptyId, state });
  }
}

export const remoteControlService = new RemoteControlService();

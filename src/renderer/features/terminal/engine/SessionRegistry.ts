import { TerminalSessionManager } from './TerminalSessionManager';
import type { TerminalActivity } from './resizeVeil';
import { clampKeptReady, KEPT_READY_DEFAULT } from '@renderer/state/settings';
import { markViewed, pickEvictions } from './keptTerminals';
import { isOrchestratorTask } from '@shared/orchestrator';
import { parsePtyId, type PtyId } from '@shared/ptyIds';
import { clock, devMemoryEvent, ipc } from '@renderer/platform';

interface AttachOptions {
  id: string;
  cwd: string;
  container: HTMLElement;
  shellOnly?: boolean;
  mainOwned?: boolean;
  themeId?: string;
}

class SessionRegistryImpl {
  private sessions = new Map<string, TerminalSessionManager>();
  private activityListeners = new Map<string, Set<(activity: TerminalActivity) => void>>();
  private _isDark = true;
  private _themeId = 'default';
  /** Task panes, most recently viewed first (see keptTerminals). */
  private recent: string[] = [];
  private keptReady = KEPT_READY_DEFAULT;
  /** whenLive callers waiting for a session to connect, by id. */
  private liveWaiters = new Map<string, Set<(session: TerminalSessionManager | null) => void>>();

  getOrCreate(opts: Omit<AttachOptions, 'container'>): TerminalSessionManager {
    let session = this.sessions.get(opts.id);
    if (!session) {
      session = new TerminalSessionManager({
        id: opts.id,
        cwd: opts.cwd,
        isDark: this._isDark,
        shellOnly: opts.shellOnly,
        mainOwned: opts.mainOwned,
        themeId: opts.themeId ?? this._themeId,
        onActivity: (activity) => {
          for (const listener of this.activityListeners.get(opts.id) ?? []) listener(activity);
        },
        onShown: () => this.viewed(opts.id),
        onLive: () => this.wentLive(opts.id),
      });
      this.sessions.set(opts.id, session);
      devMemoryEvent('terminal.created', { id: opts.id });
    }
    return session;
  }

  attach(opts: AttachOptions): TerminalSessionManager {
    const session = this.getOrCreate(opts);
    void session.attach(opts.container);
    return session;
  }

  detach(id: string): void {
    const session = this.sessions.get(id);
    if (session) {
      session.detach();
      devMemoryEvent('terminal.detached', { id });
    }
  }

  /** Hear session `id`'s resizes, fits and output, whether or not it exists
   *  yet (a pane's veil mounts before the pane attaches). Returns the
   *  unsubscribe. */
  onActivity(id: string, listener: (activity: TerminalActivity) => void): () => void {
    let listeners = this.activityListeners.get(id);
    if (!listeners) this.activityListeners.set(id, (listeners = new Set()));
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) this.activityListeners.delete(id);
    };
  }

  get(id: string): TerminalSessionManager | undefined {
    return this.sessions.get(id);
  }

  has(id: string): boolean {
    return this.sessions.has(id);
  }

  dispose(id: string): void {
    const session = this.sessions.get(id);
    if (session) this.drop(id, session);
  }

  /**
   * Session `id` once it is connected to its PTY, now or later (its pane may
   * not have mounted yet), or null if it isn't within `timeoutMs`.
   */
  whenLive(id: string, timeoutMs: number): Promise<TerminalSessionManager | null> {
    const session = this.sessions.get(id);
    if (session?.isLive) return Promise.resolve(session);
    return new Promise((resolve) => {
      let waiters = this.liveWaiters.get(id);
      if (!waiters) this.liveWaiters.set(id, (waiters = new Set()));
      const settle = (live: TerminalSessionManager | null) => {
        cancel();
        waiters.delete(settle);
        if (waiters.size === 0) this.liveWaiters.delete(id);
        resolve(live);
      };
      const cancel = clock.after(timeoutMs, () => settle(null));
      waiters.add(settle);
    });
  }

  private wentLive(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    for (const settle of [...(this.liveWaiters.get(id) ?? [])]) settle(session);
  }

  /**
   * Focus a task's terminal that is on screen: its agent pane, or the tab its
   * shell drawer shows. False when that terminal isn't shown.
   */
  focusActive(taskId: string, where: 'agent' | 'drawer'): boolean {
    for (const [id, session] of this.sessions) {
      const pty = parsePtyId(id);
      if (!session.isShown || !('taskId' in pty) || pty.taskId !== taskId) continue;
      if ((pty.kind === 'agent') !== (where === 'agent')) continue;
      session.focus();
      return true;
    }
    return false;
  }

  /** How many task terminals stay ready (the "Terminals kept ready" setting).
   *  Disposes any now past the count. */
  setKeptReady(count: number): void {
    this.keptReady = clampKeptReady(count);
    this.evictOverflow();
  }

  /** A task pane was shown: keep it, and dispose the least recent past the
   *  count (its xterm and attach client). The session keeps
   *  running; the next pane mount creates the terminal again and re-attaches. */
  private viewed(id: string): void {
    if (!this.sessions.get(id)?.isTaskPane) return;
    this.recent = markViewed(this.recent, id);
    this.evictOverflow();
  }

  private evictOverflow(): void {
    const held = (id: string) => {
      const s = this.sessions.get(id);
      return !!s && (s.isShown || s.isBusy);
    };
    for (const id of pickEvictions(this.recent, this.keptReady, held)) this.dispose(id);
  }

  private drop(id: string, session: TerminalSessionManager): void {
    session.dispose();
    devMemoryEvent('terminal.disposed', { id });
    this.sessions.delete(id);
    this.recent = this.recent.filter((x) => x !== id);
  }

  /** Live terminals, their scrollback lines and WebGL contexts (the dev memory log). */
  memoryStats(): { count: number; bufferLines: number; webgl: number } {
    let bufferLines = 0;
    let webgl = 0;
    for (const session of this.sessions.values()) {
      const stats = session.memoryStats();
      bufferLines += stats.bufferLines;
      if (stats.webgl) webgl++;
    }
    return { count: this.sessions.size, bufferLines, webgl };
  }

  /** Dispose a task's shell drawer: its first shell and every tab added
   *  beside it. Not the agent's terminal or service tabs. */
  disposeTaskShells(taskId: string): void {
    this.disposeWhere((pty) => pty.kind === 'shell' && pty.taskId === taskId);
  }

  /** Dispose a task's service run and logs tabs, whose PTYs main has killed. */
  disposeTaskServices(taskId: string): void {
    this.disposeWhere((pty) => pty.kind === 'service' && pty.taskId === taskId);
  }

  /** Dispose every task's agent terminal: their sessions show as conversations now. */
  disposeTaskAgents(): void {
    this.disposeWhere((pty) => pty.kind === 'agent' && !isOrchestratorTask(pty.taskId));
  }

  private disposeWhere(matches: (pty: PtyId) => boolean): void {
    for (const [id, session] of this.sessions) {
      if (matches(parsePtyId(id))) this.drop(id, session);
    }
  }

  /**
   * Restart every agent + shell PTY of a task, so new env vars (ports) are
   * picked up. Not service PTYs: main owns them; a service takes the new ports
   * on its next run.
   */
  async restartAllForTask(taskId: string): Promise<void> {
    const resp = await ipc().invoke('pty:listForTask', taskId, {
      kinds: ['agent', 'bridge', 'shell'],
    });
    if (!resp.success || !resp.data) return;
    const targets: TerminalSessionManager[] = [];
    for (const id of resp.data) {
      const session = this.sessions.get(id);
      if (session) targets.push(session);
    }
    // One shown as a conversation has no terminal here: main restarts it.
    const asConversation = !this.sessions.has(taskId) && resp.data.includes(taskId);
    await Promise.all([
      ...targets.map((s) => s.restart()),
      ...(asConversation ? [this.restartAgent(taskId)] : []),
    ]);
  }

  /**
   * Restart a task's agent session so it is dispatched again (fresh
   * environment and spawn args, same Claude session). A mounted pane restarts
   * in place; otherwise main stops the job and the next attach dispatches.
   * Main tells the person of a restart it refuses, so none rejects here.
   */
  async restartAgent(taskId: string): Promise<void> {
    const session = this.sessions.get(taskId);
    if (session) await session.restart();
    else await ipc().invoke('pty:restartSession', taskId);
  }

  setAllTerminalThemes(themeId: string, isDark: boolean): void {
    this._themeId = themeId;
    this._isDark = isDark;
    for (const session of this.sessions.values()) {
      session.setTerminalTheme(themeId, isDark);
    }
  }

  setAllTerminalFonts(fontFamily: string): void {
    for (const session of this.sessions.values()) {
      session.setTerminalFont(fontFamily);
    }
  }
}

export const sessionRegistry = new SessionRegistryImpl();

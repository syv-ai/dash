import path from 'path';
import type { WebContents } from 'electron';
import { caught } from '@shared/caught';
import type { TaskPort, PortLiveness } from '@shared/ports';
import type { AddTabOpts } from '@shared/drawerTabs';
import type { ToastPayload } from '@shared/toast';
// Service tab ids derive from the label via the shared slugifier (50-char cap is
// inconsequential for short port labels and keeps tabId/ownership in lockstep).
import { slugify as slug } from '@shared/slug';
import { servicePtyId } from '@shared/ptyIds';
import { failureLine } from '@main/utils/failureLine';

export interface RunnerDeps {
  getTaskPath(taskId: string): string | undefined;
  getPorts(taskId: string): TaskPort[];
  /** The task's allocated `ENV_VAR=port` pairs, injected only by spawnServicePty:
   *  startCommandPty keys its injection off the worktree root and would miss a
   *  service in a `cwd` subdir. */
  portEnv(taskId: string): Record<string, string>;
  /** Drop a tab's terminal snapshot: service tabs reuse their ids, so a fresh
   *  run would otherwise replay the previous run's output. */
  clearSnapshot(tabId: string): void;
  drawerTabsAdd(taskId: string, opts: AddTabOpts): { id: string };
  /** Close a drawer tab if it exists (DrawerTabsService.close is a no-op for missing ids). */
  drawerTabsCloseIfExists(tabId: string): void;
  startPty(opts: {
    id: string;
    command: string;
    /** A string is a raw Windows command line. */
    args: string[] | string;
    cwd: string;
    cols: number;
    rows: number;
    env: Record<string, string>;
    owner: WebContents | null;
    taskId: string;
    featureId: string;
    /** Fires only on self-death — explicit kills never reach it (see startCommandPty). */
    onExit?: () => void;
  }): Promise<unknown>;
  killPty(id: string): void;
  ptyAlive(id: string): boolean;
  /** Run a short-lived command via the user's shell; resolves with exit code + stderr tail. */
  exec(command: string, cwd: string): Promise<{ code: number; stderrTail: string }>;
  /** How to run a command line in the user's shell on this platform. */
  commandShell(command: string): { file: string; ptyArgs: string[] | string };
  listeningPids(port: number): Promise<number[]>;
  /** A process's executable name; null when unknown. */
  processName(pid: number): Promise<string | null>;
  /** End a process Dash didn't start (on Windows, with its children); why it failed, or null. */
  killPid(pid: number): Promise<string | null>;
  liveness(taskId: string, hostPort: number): PortLiveness;
  notifyChanged(taskId: string): void;
  toast(payload: ToastPayload): void;
  /** Surface a service tab. `reset`: the PTY was just respawned under the same
   *  id (Run again), so the renderer re-links its cached session instead of
   *  showing the dead one. */
  focusTab(taskId: string, tabId: string, opts?: { reset?: boolean }): void;
  sleep(ms: number): Promise<void>;
  /** Plain text of a PTY's mirror (ptyRegistry.readText); null when it is gone. */
  ptyText(id: string, lines: number): Promise<string | null>;
}

export interface OpResult {
  ok: boolean;
  message?: string;
}

const STAGGER_MS = 300;

/** Runs the agent-recorded service commands from .dash/ports.json; the commands
 *  are the abstraction, so Dash never knows whether a service is compose, a
 *  script or a bespoke runner. Owned = Dash spawned its run tab and the PTY lives. */
export class ServiceRunner {
  /** `${taskId}:${slug(label)}` → run-tab id; logs tabs are never recorded. Keyed
   *  by slug like the tabId: two labels that slug-collide share one tab and PTY,
   *  so they must share one entry or start/stop/status/logs cross-wire. */
  private owned = new Map<string, string>();

  constructor(private readonly deps: RunnerDeps) {}

  private key(taskId: string, label: string): string {
    return `${taskId}:${slug(label)}`;
  }

  private ownedTabId(taskId: string, label: string): string | null {
    const tabId = this.owned.get(this.key(taskId, label));
    if (!tabId) return null;
    if (!this.deps.ptyAlive(tabId)) return null;
    return tabId;
  }

  /** Say in the service's toast why an op didn't run; the result carries it too, for dashctl. */
  private refuse(port: TaskPort, title: string, reason: string): OpResult {
    this.deps.toast(serviceError(port, title, reason));
    return { ok: false, message: reason };
  }

  /** The task's port entry for a service label (the control API names services by label). */
  findPort(taskId: string, label: string): TaskPort | undefined {
    return this.deps.getPorts(taskId).find((p) => p.label === label);
  }

  /** The run tab's last `lines` lines as plain text; null unless Dash owns a live run PTY. */
  async output(taskId: string, label: string, lines: number): Promise<string | null> {
    const tabId = this.ownedTabId(taskId, label);
    if (!tabId) return null;
    return this.deps.ptyText(tabId, lines);
  }

  status(taskId: string): Record<string, { ownedTabId: string | null }> {
    const out: Record<string, { ownedTabId: string | null }> = {};
    for (const p of this.deps.getPorts(taskId)) {
      out[p.label] = { ownedTabId: this.ownedTabId(taskId, p.label) };
    }
    return out;
  }

  /** The one service-PTY spawn path, so a service never spawns without its ports. */
  private spawnServicePty(
    taskId: string,
    opts: { id: string; cwd: string; shellCommand: string; onExit?: () => void },
  ): Promise<unknown> {
    const shell = this.deps.commandShell(opts.shellCommand);
    return this.deps.startPty({
      id: opts.id,
      command: shell.file,
      args: shell.ptyArgs,
      cwd: opts.cwd,
      cols: 120,
      rows: 30,
      env: this.deps.portEnv(taskId),
      owner: null,
      taskId,
      featureId: 'ports',
      onExit: opts.onExit,
    });
  }

  async start(taskId: string, port: TaskPort): Promise<OpResult> {
    const refused = `Couldn't start ${port.label}`;
    if (!port.runCommand) return this.refuse(port, refused, `${port.label} has no run command`);
    const taskPath = this.deps.getTaskPath(taskId);
    if (!taskPath) return this.refuse(port, refused, `task ${taskId} not found`);

    const tabId = servicePtyId(taskId, slug(port.label));
    if (this.owned.get(this.key(taskId, port.label))) {
      try {
        this.deps.killPty(tabId);
      } catch {
        /* already gone */
      }
    }
    try {
      // The tab row may still exist from a previous run (respawn into the same
      // id would hit the PK) — close it first; close() is a no-op when absent.
      this.deps.drawerTabsCloseIfExists(tabId);
      this.deps.clearSnapshot(tabId);
      // Spawn the PTY before adding the tab: the tab makes the renderer attach,
      // and attaching to a not-yet-spawned PTY shows the "not running" fallback.
      await this.spawnServicePty(taskId, {
        id: tabId,
        cwd: port.cwd ? path.join(taskPath, port.cwd) : taskPath,
        shellCommand: port.runCommand,
        // start/stop notify explicitly; this covers a service dying on its own.
        onExit: () => this.handleSelfExit(taskId, port.label, tabId),
      });
      this.deps.drawerTabsAdd(taskId, {
        kind: 'service',
        label: port.label,
        featureId: 'ports',
        id: tabId,
      });
      this.owned.set(this.key(taskId, port.label), tabId);
      this.deps.notifyChanged(taskId);
      this.deps.focusTab(taskId, tabId, { reset: true });
      return { ok: true };
    } catch (err) {
      const reason = errorText(err);
      caught('serviceRunner.start', err, `${port.label} of task ${taskId} did not start`);
      this.deps.toast(serviceError(port, `Couldn't start ${port.label}`, reason));
      return { ok: false, message: `Couldn't start ${port.label}: ${reason}` };
    }
  }

  private handleSelfExit(taskId: string, label: string, tabId: string): void {
    if (this.owned.get(this.key(taskId, label)) !== tabId) return;
    this.owned.delete(this.key(taskId, label));
    this.deps.notifyChanged(taskId);
  }

  /** A service run tab was closed in the UI. Its kill bypasses the self-exit hook,
   *  so drop ownership here and notify, or the panel keeps a dead "Stop". A logs
   *  tab's id matches nothing and just refreshes. */
  releaseTab(taskId: string, tabId: string): void {
    for (const [key, owned] of this.owned) {
      if (owned === tabId) this.owned.delete(key);
    }
    this.deps.notifyChanged(taskId);
  }

  async stop(taskId: string, port: TaskPort): Promise<OpResult> {
    // 1. Dash-owned and alive → kill our PTY.
    const ownedTab = this.ownedTabId(taskId, port.label);
    if (ownedTab) {
      this.deps.killPty(ownedTab);
      this.owned.delete(this.key(taskId, port.label));
      this.deps.notifyChanged(taskId);
      return { ok: true };
    }
    // 2. Agent-recorded stop command. A failure does NOT fall through to a
    //    PID kill — the agent said this is the right way to stop it; a broken
    //    stop command is a signal to fix, not bypass.
    if (port.stopCommand) {
      const taskPath = this.deps.getTaskPath(taskId);
      if (!taskPath)
        return this.refuse(port, `Couldn't stop ${port.label}`, `task ${taskId} not found`);
      const cwd = port.cwd ? path.join(taskPath, port.cwd) : taskPath;
      const { code, stderrTail } = await this.deps.exec(port.stopCommand, cwd);
      if (code !== 0) {
        const title = `Stop command for ${port.label} exited ${code}`;
        this.deps.toast({
          ...serviceError(port, title, failureLine(stderrTail) || undefined),
          whole: stderrTail || undefined,
        });
        return { ok: false, message: stderrTail ? `${title}: ${stderrTail}` : title };
      }
      return { ok: true };
    }
    // 3. Last resort: end whatever listens on the port, for a plain process.
    //    A container-published port is held by Docker's or WSL's proxy, and
    //    killing that would take Docker down with it: it's left alone, and
    //    the agent's stop command is the way to stop such a service.
    const pids = await this.deps.listeningPids(port.hostPort);
    if (pids.length === 0) {
      const message = `Nothing listening on :${port.hostPort}`;
      this.deps.toast(serviceError(port, message));
      return { ok: false, message };
    }
    const listeners = await Promise.all(
      pids.map(async (pid) => ({ pid, name: await this.deps.processName(pid) })),
    );
    const targets = listeners.filter((l) => !isPortProxy(l.pid, l.name));
    if (targets.length === 0) {
      const holder = listeners.map((l) => l.name ?? `PID ${l.pid}`).join(', ');
      const title = `:${port.hostPort} is held by ${holder}, which Dash won't stop`;
      const description = `Add a stop command for ${port.label} to .dash/ports.json.`;
      this.deps.toast(serviceError(port, title, description));
      return { ok: false, message: `${title}. ${description}` };
    }
    const failures = (await Promise.all(targets.map((t) => this.deps.killPid(t.pid)))).filter(
      (f): f is string => f !== null,
    );
    if (failures.length > 0) {
      const title = `Couldn't stop ${port.label}`;
      const reason = failures.join('; ');
      this.deps.toast(serviceError(port, title, reason));
      return { ok: false, message: `${title}: ${reason}` };
    }
    this.deps.toast({
      kind: 'info',
      title: `Stopping ${targets.map((t) => `PID ${t.pid}`).join(', ')} (:${port.hostPort})`,
    });
    return { ok: true };
  }

  async logs(taskId: string, port: TaskPort): Promise<OpResult> {
    const ownedTab = this.ownedTabId(taskId, port.label);
    if (ownedTab) {
      this.deps.focusTab(taskId, ownedTab);
      return { ok: true };
    }
    const refused = `Couldn't open logs for ${port.label}`;
    if (!port.logsCommand) return this.refuse(port, refused, `${port.label} has no logs command`);
    const taskPath = this.deps.getTaskPath(taskId);
    if (!taskPath) return this.refuse(port, refused, `task ${taskId} not found`);
    const tabId = servicePtyId(taskId, slug(port.label), true);
    try {
      // Logs tabs are NOT ownership — closing one just kills the tail.
      if (this.deps.ptyAlive(tabId)) this.deps.killPty(tabId);
      this.deps.drawerTabsCloseIfExists(tabId);
      this.deps.clearSnapshot(tabId);
      const tab = this.deps.drawerTabsAdd(taskId, {
        kind: 'service',
        label: `${port.label} logs`,
        featureId: 'ports',
        id: tabId,
      });
      await this.spawnServicePty(taskId, {
        id: tab.id,
        cwd: port.cwd ? path.join(taskPath, port.cwd) : taskPath,
        shellCommand: port.logsCommand,
      });
      this.deps.focusTab(taskId, tab.id, { reset: true });
      return { ok: true };
    } catch (err) {
      caught('serviceRunner.openLogs', err);
      const reason = errorText(err);
      this.deps.toast(serviceError(port, `Couldn't open logs for ${port.label}`, reason));
      return { ok: false, message: `Couldn't open logs for ${port.label}: ${reason}` };
    }
  }

  async startAll(taskId: string): Promise<void> {
    const failed: string[] = [];
    let first = true;
    for (const p of this.deps.getPorts(taskId)) {
      if (!p.runCommand) continue;
      if (this.deps.liveness(taskId, p.hostPort) === 'up') continue;
      // Stagger spawns so a fleet of dev servers doesn't thunder at once.
      if (!first) await this.deps.sleep(STAGGER_MS);
      first = false;
      const r = await this.start(taskId, p);
      if (!r.ok) failed.push(p.label);
    }
    if (failed.length > 0) {
      this.deps.toast({ kind: 'error', title: `Run all: failed to start ${failed.join(', ')}` });
    }
  }

  async stopAll(taskId: string): Promise<void> {
    const failed: string[] = [];
    for (const p of this.deps.getPorts(taskId)) {
      // Only touch services that are actually running — Dash-owned (live PTY)
      // or listening on the port. Skip the rest so stop-all stays a no-op on
      // idle services rather than firing stray stop commands or kills.
      const running =
        this.ownedTabId(taskId, p.label) !== null ||
        this.deps.liveness(taskId, p.hostPort) === 'up';
      if (!running) continue;
      const r = await this.stop(taskId, p);
      if (!r.ok) failed.push(p.label);
    }
    if (failed.length > 0) {
      this.deps.toast({ kind: 'error', title: `Stop all: failed to stop ${failed.join(', ')}` });
    }
  }
}

/** Processes that hold a port for a container or a VM, not for the service itself:
 *  Docker Desktop, Docker's and rootless Docker/Podman's proxies, WSL, Podman
 *  machine (gvproxy), Lima/Colima and OrbStack. */
const PORT_PROXY =
  /^(com\.docker\.|docker-proxy|wslrelay|vpnkit|gvproxy|rootlessport|rootlesskit|limactl|orbstack)/i;

/** A proxy listener, or Windows' System process (pid 4), which holds http.sys's ports. */
function isPortProxy(pid: number, name: string | null): boolean {
  return pid === 4 || name === 'System' || (name !== null && PORT_PROXY.test(name));
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** One toast per service: a retry that fails again updates it in place. */
function serviceError(port: TaskPort, title: string, description?: string): ToastPayload {
  return { kind: 'error', title, description, key: `service:${port.label}` };
}

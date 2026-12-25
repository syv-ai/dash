import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { caught } from '@shared/caught';
import type { Project, StoredTask } from '@shared/types';
import { databaseService } from '@main/db';
import { isOrchestratorProject } from '@shared/orchestrator';
import { broadcast } from '@main/utils/broadcast';
import { watchFolder } from '@main/utils/watchFolder';
import { setupTaskPorts } from './taskPorts';

/** What the ports config bus carries, by event name. */
export interface PortsConfigEventMap {
  /** A valid ports.json was applied. */
  'ports:config': [{ taskId: string }];
  /** An invalid ports.json was read; nothing was applied. */
  'ports:configError': [{ taskId: string; errors: string[] }];
}

/** What the watcher reads of a task to decide whether to follow it. */
type FollowedTask = Pick<StoredTask, 'id' | 'projectId' | 'path' | 'useWorktree' | 'archivedAt'>;

// ports.json changes rarely; this also absorbs editors' several events per save.
const DEBOUNCE_MS = 2000;
const DASH_DIR = '.dash';
const PORTS_FILE = 'ports.json';

/** What the watcher needs outside itself. */
export interface PortsConfigWatcherDeps {
  /** The projects and tasks whose worktrees are watched from startup. */
  db?: Pick<typeof databaseService, 'getListedProjects' | 'getProject' | 'getTasks'>;
  /** Re-applies a task's ports.json, pushing what's wrong with it onto `errors`. */
  setupTask?: (args: { taskId: string; worktreePath: string }, errors: string[]) => void;
  /** Tells the renderer the task's ports were re-read. */
  notify?: (taskId: string) => void;
}

/**
 * Watches each worktree task's `.dash/ports.json`: on a change, debounced, it
 * re-runs setupTask and broadcasts `ports:configChanged`, so agent edits keep
 * SQLite fresh with no drawer open.
 *
 * @internal exported for its tests; the app uses `portsConfigWatcher`.
 */
export class PortsConfigWatcher {
  /** In-process bus for main-side consumers (PortsSetupWizard), a copy of the renderer's notifications. */
  readonly events = new EventEmitter<PortsConfigEventMap>();
  private readonly watches = new Map<string, () => void>();
  // A delete's awaits leave its row readable, so a page's ports hold can ask to
  // watch a folder being removed (Windows then refuses to delete .dash/). Task
  // ids are never reused, so a retired one stays refused.
  private readonly retired = new Set<string>();
  private readonly db: NonNullable<PortsConfigWatcherDeps['db']>;
  private readonly setupTask: NonNullable<PortsConfigWatcherDeps['setupTask']>;
  private readonly notify: NonNullable<PortsConfigWatcherDeps['notify']>;
  // Set at quit: a page's hold can still arrive while Dash quits, and must open nothing.
  private closed = false;

  constructor(deps: PortsConfigWatcherDeps = {}) {
    this.db = deps.db ?? databaseService;
    this.setupTask = deps.setupTask ?? setupTaskPorts;
    this.notify = deps.notify ?? ((taskId) => broadcast('ports:configChanged', { taskId }));
  }

  /**
   * Watch the task's ports.json. Idempotent; a watch lives for its task
   * (retired on deletion, all closed at quit). A `.dash/` that doesn't exist
   * yet is waited for.
   */
  watch(taskId: string, worktreePath: string): void {
    if (this.closed || this.watches.has(taskId) || this.retired.has(taskId)) return;
    const close = watchFolder(path.join(worktreePath, DASH_DIR), {
      debounceMs: DEBOUNCE_MS,
      ignore: (rel) => rel !== PORTS_FILE,
      // A deleted worktree's task is on its way out; nothing above it is its config.
      root: worktreePath,
      onChange: () => this.applyConfig(taskId, worktreePath),
    });
    this.watches.set(taskId, close);
  }

  /** At startup: follow the ports config of every task, as the watches don't outlive a run. */
  start(): void {
    for (const project of this.db.getListedProjects()) {
      for (const task of this.db.getTasks(project.id)) this.follow(task, project);
    }
  }

  /**
   * Watch the task's ports config while it is a live worktree task in an
   * unarchived project the person added, whose folder is there, and close its
   * watch otherwise:
   * the one rule for the start, a restore and an adopt.
   */
  followTask(task: FollowedTask): void {
    this.follow(task, this.db.getProject(task.projectId));
  }

  private follow(
    task: FollowedTask,
    project: Pick<Project, 'id' | 'archivedAt'> | undefined,
  ): void {
    // The orchestrator's folder is Dash's scratch folder: no ports.json there is a project's.
    const listed = project && !isOrchestratorProject(project.id);
    const live = listed && !project.archivedAt && task.useWorktree && !task.archivedAt;
    if (live && fs.existsSync(task.path)) this.watch(task.id, task.path);
    else this.unwatch(task.id);
  }

  /** Close the task's watch (an archive); a later `watch` arms it again. */
  unwatch(taskId: string): void {
    this.watches.get(taskId)?.();
    this.watches.delete(taskId);
  }

  /** Close the task's watch for good (task deletion): a later `watch` for it does nothing. */
  retire(taskId: string): void {
    this.retired.add(taskId);
    this.unwatch(taskId);
  }

  /** Close every watch, and open none from here on (quit). */
  dispose(): void {
    this.closed = true;
    for (const close of this.watches.values()) close();
    this.watches.clear();
  }

  private applyConfig(taskId: string, worktreePath: string): void {
    const errors: string[] = [];
    try {
      this.setupTask({ taskId, worktreePath }, errors);
    } catch (err) {
      caught('portsConfig.apply', err, `task ${taskId}`);
      errors.push(err instanceof Error ? err.message : String(err));
    }
    // The panel reads the DB, which setupTask just re-applied or cleared.
    this.notify(taskId);
    // A valid config advances the setup wizard; an invalid one keeps it waiting
    // and shows the errors, so a corrected rewrite re-advances it.
    if (errors.length > 0) this.events.emit('ports:configError', { taskId, errors });
    else this.events.emit('ports:config', { taskId });
  }
}

export const portsConfigWatcher = new PortsConfigWatcher();

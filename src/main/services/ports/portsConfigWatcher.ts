import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { DatabaseService } from '@main/db';
import { broadcast } from '@main/utils/broadcast';
import { watchFolder } from '@main/utils/watchFolder';
import { WorkspacePortsRuntime } from './WorkspacePortsRuntime';

/** What the ports config bus carries, by event name. */
export interface PortsConfigEventMap {
  /** A valid ports.json was applied. */
  'ports:config': [{ taskId: string }];
  /** An invalid ports.json was read; nothing was applied. */
  'ports:configError': [{ taskId: string; errors: string[] }];
}

/** In-process bus for main-side consumers (PortsSetupWizard), a copy of the renderer's notifications. */
export const portsConfigEvents = new EventEmitter<PortsConfigEventMap>();

// ports.json changes rarely; this also absorbs editors' several events per save.
const DEBOUNCE_MS = 2000;
const DASH_DIR = '.dash';
const PORTS_FILE = 'ports.json';

const watches = new Map<string, () => void>();
// A delete's awaits leave its row readable, so a page's ports hold can ask to
// watch a folder being removed (Windows then refuses to delete .dash/). Task
// ids are never reused, so a retired one stays refused.
const retired = new Set<string>();

/**
 * Watch the task's `.dash/ports.json`: on a change, debounced, re-run
 * setupTask and broadcast `ports:configChanged`. Idempotent; a watch lives for
 * its task (retired on deletion, all closed at quit), so agent edits keep
 * SQLite fresh with no drawer open. A `.dash/` that doesn't exist yet is
 * waited for.
 */
export function watchPortsConfig(taskId: string, worktreePath: string): void {
  if (watches.has(taskId) || retired.has(taskId)) return;
  const close = watchFolder(path.join(worktreePath, DASH_DIR), {
    debounceMs: DEBOUNCE_MS,
    ignore: (rel) => rel !== PORTS_FILE,
    // A deleted worktree's task is on its way out; nothing above it is its config.
    root: worktreePath,
    onChange: () => applyConfig(taskId, worktreePath),
  });
  watches.set(taskId, close);
}

/** At startup: watch the ports config of every live worktree task whose folder is there, as the watches don't outlive a run. */
export function startPortsConfigWatches(): void {
  for (const project of DatabaseService.getProjects()) {
    if (project.archivedAt) continue;
    for (const task of DatabaseService.getTasks(project.id)) {
      if (task.useWorktree && !task.archivedAt && fs.existsSync(task.path)) {
        watchPortsConfig(task.id, task.path);
      }
    }
  }
}

/** Close the task's watch for good (task deletion): a later watchPortsConfig for it does nothing. */
export function retirePortsConfigWatch(taskId: string): void {
  retired.add(taskId);
  watches.get(taskId)?.();
  watches.delete(taskId);
}

/** Close every watch (quit). */
export function stopPortsConfigWatches(): void {
  for (const close of watches.values()) close();
  watches.clear();
}

function applyConfig(taskId: string, worktreePath: string): void {
  const errors: string[] = [];
  try {
    WorkspacePortsRuntime.setupTask({ taskId, worktreePath }, errors);
  } catch (err) {
    console.error('[portsConfigWatcher] setupTask failed', taskId, err);
    errors.push(err instanceof Error ? err.message : String(err));
  }
  // The panel reads the DB, which setupTask just re-applied or cleared.
  broadcast('ports:configChanged', { taskId });
  // A valid config advances the setup wizard; an invalid one keeps it waiting
  // and shows the errors, so a corrected rewrite re-advances it.
  if (errors.length > 0) portsConfigEvents.emit('ports:configError', { taskId, errors });
  else portsConfigEvents.emit('ports:config', { taskId });
}

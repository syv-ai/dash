import * as fs from 'fs';
import * as path from 'path';
import { EventEmitter } from 'events';
import { broadcast } from '@main/utils/broadcast';
import { watchDir } from '@main/utils/watchDir';
import { WorkspacePortsRuntime } from './WorkspacePortsRuntime';

/** In-process bus for main-side consumers (PortsSetupWizard), a copy of the
 *  renderer's notifications: 'ports:config' ({ taskId }) on a valid ports.json,
 *  'ports:configError' ({ taskId, errors }) on an invalid one. */
export const events = new EventEmitter();

// ports.json changes rarely; this also absorbs editors' several events per save.
const DEBOUNCE_MS = 2000;
const DASH_DIR = '.dash';
const PORTS_FILE = 'ports.json';

interface WatcherEntry {
  // null when armed before .dash/ existed; the next ensureWatching retries.
  close: (() => void) | null;
  worktreePath: string;
}

const entries = new Map<string, WatcherEntry>();

/**
 * Watch the task's `.dash/` for `ports.json` and the setup sentinel: on any
 * change, debounced, re-run setupTask and broadcast `ports:configChanged`.
 * Idempotent; a watcher lives for its task (`stop` on deletion, `stopAll` at
 * quit), so agent edits keep SQLite fresh with no drawer open.
 *
 * The directory, not the file: fs.watch on a missing file errors, and an atomic
 * save (tmp → rename) leaves a file watch on the deleted inode on macOS.
 */
export function ensureWatching(taskId: string, worktreePath: string): void {
  let entry = entries.get(taskId);
  if (!entry) {
    entry = { close: null, worktreePath };
    entries.set(taskId, entry);
  }
  if (!entry.close) armWatcher(entry, taskId);
}

function armWatcher(entry: WatcherEntry, taskId: string): void {
  const dashDir = path.join(entry.worktreePath, DASH_DIR);
  // Deferred until .dash/ exists — ensureWatching retries the arm on its next call.
  if (!fs.existsSync(dashDir)) return;

  try {
    // .dash dir may vanish if the user deletes the worktree out from under us;
    // watchDir suppresses the unhandled-error logs in that case.
    entry.close = watchDir(dashDir, {
      filter: (filename) => filename === PORTS_FILE,
      debounceMs: DEBOUNCE_MS,
      onChange: () => {
        if (!entries.has(taskId)) return;
        const errors: string[] = [];
        try {
          WorkspacePortsRuntime.setupTask({ taskId, worktreePath: entry.worktreePath }, errors);
        } catch (err) {
          console.error('[PortsConfigWatcher] setupTask failed', taskId, err);
          errors.push(err instanceof Error ? err.message : String(err));
        }
        notifyConfigChanged(taskId, errors);
      },
    });
  } catch (err) {
    console.error('[PortsConfigWatcher] fs.watch failed', taskId, err);
  }
}

/** Close the watcher and drop the entry (task deletion). */
export function stop(taskId: string): void {
  const entry = entries.get(taskId);
  if (!entry) return;
  closeEntry(entry);
  entries.delete(taskId);
}

export function stopAll(): void {
  for (const [taskId, entry] of Array.from(entries.entries())) {
    closeEntry(entry);
    entries.delete(taskId);
  }
}

function closeEntry(entry: WatcherEntry): void {
  entry.close?.();
}

function notifyConfigChanged(taskId: string, errors: string[]): void {
  // The panel reads the DB, which setupTask just re-applied or cleared.
  broadcast('ports:configChanged', { taskId });
  // In-process: a valid config advances the setup wizard; an invalid one keeps
  // it waiting and shows the errors, so a corrected rewrite re-advances it.
  if (errors.length > 0) {
    events.emit('ports:configError', { taskId, errors });
  } else {
    events.emit('ports:config', { taskId });
  }
}

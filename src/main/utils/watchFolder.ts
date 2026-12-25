import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';

/** The folder itself, or its nearest existing ancestor no higher than `root`; null when none exists. */
function nearestExisting(dir: string, root: string | undefined): string | null {
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(d)) return d;
    if (d === root || path.dirname(d) === d) return null;
  }
}

/**
 * Which folder sits at `dir`, or null when nothing is there. macOS reports a
 * folder's creation made just before the watch began; an unchanged identity
 * tells that replay from a folder replaced at the path.
 */
function folderIdentity(dir: string): string | null {
  try {
    const st = fs.statSync(dir);
    return `${st.ino}:${st.birthtimeMs}`;
  } catch (err) {
    caught('watchFolder.identity', err);
    return null;
  }
}

export interface WatchFolderOptions {
  debounceMs: number;
  onChange: () => void;
  /** Drops events for paths under the folder (relative to it) that don't count. */
  ignore?: (relPath: string) => boolean;
  /** The highest folder a missing `dir` is waited for from; above it, nothing is watched. */
  root?: string;
}

/**
 * Watch a folder and everything under it, calling `onChange` once events
 * settle. A folder that doesn't exist yet (or is deleted) is waited for: its
 * nearest existing ancestor (up to `root`) is watched, without recursion,
 * until it appears, which counts as a change. Never throws; returns `close`
 * (idempotent).
 */
export function watchFolder(dir: string, opts: WatchFolderOptions): () => void {
  let watchers: fs.FSWatcher[] = [];
  let watched: string | null = null;
  // Bumped by each arm: a closed watch can still deliver events already queued for it.
  let armed = 0;
  let identity: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  const name = path.basename(dir);

  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!closed) opts.onChange();
    }, opts.debounceMs);
  };
  const disarm = () => {
    for (const w of watchers) {
      try {
        w.close();
      } catch {
        // Already closed.
      }
    }
    watchers = [];
    watched = null;
  };
  // An event naming the folder itself: was it replaced (or removed)? A watch
  // on a replaced folder may never fire again, even when the new one reuses
  // its inode. On macOS only an identity change counts, as it replays the
  // folder's own creation; elsewhere birth times can be 0 (tmpfs, NFS), so any
  // rename of it does.
  const replacedBy = (event: fs.WatchEventType) =>
    process.platform === 'darwin' ? folderIdentity(dir) !== identity : event === 'rename';
  // Point the watch at the folder or its nearest ancestor. A rename is the
  // folder appearing or going: re-point, since a deleted folder's watch never
  // fires again.
  const arm = (force: boolean) => {
    if (closed) return;
    const target = nearestExisting(dir, opts.root);
    if (!target || (!force && target === watched)) return;
    disarm();
    const generation = ++armed;
    const own = target === dir;
    const lost = (err: Error) => {
      // A watch ends with its folder (EPERM on Windows); any other end is a fault.
      if (fs.existsSync(target)) caught('watchFolder.lost', err, `${target}: re-arming`);
      disarm();
      arm(true);
      schedule();
    };
    try {
      const watcher = fs.watch(target, { recursive: own }, (event, filename) => {
        if (generation !== armed) return;
        const self = own && (!filename || filename === name);
        const replaced = self && replacedBy(event);
        if (own && !replaced && filename && opts.ignore?.(filename)) return;
        const before = watched;
        if (!own || replaced || event === 'rename') arm(replaced);
        if (own || watched !== before) schedule();
      });
      watcher.on('error', lost);
      watchers = [watcher];
      // Node builds Linux's recursive watch itself, one inotify watch per
      // folder. A folder replaced at its path before Node stats it passes for
      // the old one: Node reports nothing, and its watch stays on the removed
      // inode. A plain watch on the folder still hears its own removal, named
      // for the folder (a child of the same name only costs a spare re-arm).
      if (own && process.platform === 'linux') {
        const sentinel = fs.watch(dir, { recursive: false }, (event, filename) => {
          if (generation !== armed || event !== 'rename' || filename !== name) return;
          arm(true);
          schedule();
        });
        sentinel.on('error', lost);
        watchers.push(sentinel);
      }
      watched = target;
      identity = own ? folderIdentity(dir) : null;
    } catch (err) {
      caught('watchFolder.watch', err, `${target} is not watched`);
    }
  };

  arm(true);
  return () => {
    closed = true;
    if (timer) clearTimeout(timer);
    timer = null;
    disarm();
  };
}

import { createWatch, ipc } from '@renderer/platform';
import type { Listing } from './model';

type Read = (cwd: string, dirPath: string) => Promise<Listing>;

export interface DirListings {
  /** Tells two trees' reads apart (`openFolderReads`). */
  readonly id: number;
  /** Read the folders not yet read for this cwd and version. A new cwd starts empty; a new version keeps what was read until each folder reads again. */
  request(cwd: string, version: number, dirPaths: readonly string[]): void;
  /** The listings read for `cwd`: empty for any cwd but the latest requested. Same map until one lands. */
  get(cwd: string): ReadonlyMap<string, Listing>;
  subscribe(listener: () => void): () => void;
}

const EMPTY: ReadonlyMap<string, Listing> = new Map();

let nextId = 0;

/**
 * One file tree's lazy folders (ignored, or symlinks), read as they open.
 * Per tree, not shared: two trees on one folder open different folders.
 * Keyed by cwd, so a read for a cwd the tree has left lands nowhere, and by
 * the disk version (`useTreeVersion`), so a change reads the open ones again.
 */
export function createDirListings(read: Read = readDir): DirListings {
  let cwd: string | null = null;
  let version = 0;
  let listings: ReadonlyMap<string, Listing> = EMPTY;
  /** The folders asked for at this cwd and version, each with its read's turn. */
  let asked = new Map<string, number>();
  let turn = 0;
  const listeners = new Set<() => void>();

  return {
    id: ++nextId,
    request(nextCwd, nextVersion, dirPaths) {
      if (nextCwd !== cwd) {
        cwd = nextCwd;
        listings = EMPTY;
        asked = new Map();
      } else if (nextVersion !== version) {
        asked = new Map();
      }
      version = nextVersion;
      for (const dirPath of dirPaths) {
        if (asked.has(dirPath)) continue;
        const mine = ++turn;
        asked.set(dirPath, mine);
        const at = asked;
        const failed = (error: unknown): Listing => ({
          error: error instanceof Error ? error.message : 'Could not list folder',
        });
        void read(nextCwd, dirPath)
          .then(undefined, failed)
          .then((listing) => {
            // Left this cwd or version, or a newer read of the folder began.
            if (at !== asked || at.get(dirPath) !== mine) return;
            listings = new Map(listings).set(dirPath, listing);
            for (const listener of [...listeners]) listener();
          });
      }
    },
    get: (at) => (at === cwd ? listings : EMPTY),
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

async function readDir(cwd: string, dirPath: string): Promise<Listing> {
  const resp = await ipc().editorListDir({ cwd, dirPath });
  return resp.success && resp.data ? resp.data : { error: resp.error ?? 'Could not list folder' };
}

/** The lazy folders a tree shows open, at its cwd and disk version. */
export interface OpenFolders {
  dirs: DirListings;
  cwd: string;
  version: number;
  dirPaths: readonly string[];
}

/**
 * A tree holds its open lazy folders' reads while it shows them (`useWatch`):
 * each new set it shows (a folder opened, a cwd or version moved) asks for
 * the ones not yet read. Nothing to stop: a read lands only where it was asked.
 */
export const openFolderReads = createWatch<OpenFolders>({
  key: ({ dirs, cwd, version, dirPaths }) => [dirs.id, cwd, version, ...dirPaths].join('\0'),
  start: ({ dirs, cwd, version, dirPaths }) => dirs.request(cwd, version, dirPaths),
});

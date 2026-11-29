import { createWatch, ipc, type Release } from '@renderer/platform';
import type { Listing } from './model';

type Read = (cwd: string, dirPath: string) => Promise<Listing>;

export interface DirListings {
  /** Tells two trees' holds apart (`openFolderReads`). */
  readonly id: number;
  /**
   * Hold `dirPaths` open at `cwd` and disk `version`, reading those not yet
   * read there. A new version, or a cwd held again after nobody held it,
   * reads them again, showing what was read until each lands. The release
   * lets the cwd go: kept for a return, dropped past `KEPT_CWDS` idle ones.
   */
  hold(cwd: string, version: number, dirPaths: readonly string[]): Release;
  /** The listings read for `cwd`. Same map until one lands. */
  get(cwd: string): ReadonlyMap<string, Listing>;
  subscribe(listener: () => void): () => void;
}

/** How many checkouts nobody holds keep their listings (a quick task switch and back reads nothing). */
export const KEPT_CWDS = 4;

const EMPTY: ReadonlyMap<string, Listing> = new Map();

interface Checkout {
  version: number;
  listings: ReadonlyMap<string, Listing>;
  /** The folders asked for at this version (since last held), each with its read's turn. */
  asked: Map<string, number>;
  holders: number;
}

let nextId = 0;

/**
 * One file tree's lazy folders (ignored, or symlinks), read as they open.
 * Per tree, not shared: two trees on one folder open different folders.
 * Held per cwd (D103), so a read for one checkout never wipes another's,
 * and per disk version (`useTreeVersion`), so a change reads the open ones
 * again. Least recently held first out, and only once nobody holds it.
 */
export function createDirListings(read: Read = readDir): DirListings {
  /** By cwd, least recently held first. */
  const checkouts = new Map<string, Checkout>();
  let turn = 0;
  const listeners = new Set<() => void>();

  function evict(): void {
    let idle = [...checkouts.values()].filter((c) => c.holders === 0).length;
    for (const [cwd, checkout] of checkouts) {
      if (idle <= KEPT_CWDS) return;
      if (checkout.holders > 0) continue;
      checkouts.delete(cwd);
      idle--;
    }
  }

  return {
    id: ++nextId,
    hold(cwd, version, dirPaths) {
      let checkout = checkouts.get(cwd);
      if (!checkout) {
        checkout = { version, listings: EMPTY, asked: new Map(), holders: 0 };
      }
      // Unwatched while nobody held it, or the disk moved: read again.
      if (checkout.holders === 0 || version !== checkout.version) checkout.asked = new Map();
      checkout.version = version;
      checkout.holders++;
      checkouts.delete(cwd);
      checkouts.set(cwd, checkout);

      const held = checkout;
      for (const dirPath of dirPaths) {
        if (held.asked.has(dirPath)) continue;
        const mine = ++turn;
        held.asked.set(dirPath, mine);
        const at = held.asked;
        const failed = (error: unknown): Listing => ({
          error: error instanceof Error ? error.message : 'Could not list folder',
        });
        void read(cwd, dirPath)
          .then(undefined, failed)
          .then((listing) => {
            // Dropped, read again since, or a newer read of the folder began.
            if (checkouts.get(cwd) !== held || at !== held.asked || at.get(dirPath) !== mine)
              return;
            held.listings = new Map(held.listings).set(dirPath, listing);
            for (const listener of [...listeners]) listener();
          });
      }

      let released = false;
      return () => {
        if (released) return;
        released = true;
        held.holders--;
        evict();
      };
    },
    get: (cwd) => checkouts.get(cwd)?.listings ?? EMPTY,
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
 * A tree holds its open lazy folders while it shows them (`useWatch`): each
 * new set (a folder opened or closed, a cwd or version moved) holds the cwd
 * and reads the ones not yet read; the set it left lets go a macrotask
 * later, so the cwd stays held across the move.
 */
export const openFolderReads = createWatch<OpenFolders>({
  key: ({ dirs, cwd, version, dirPaths }) => [dirs.id, cwd, version, ...dirPaths].join('\0'),
  start: ({ dirs, cwd, version, dirPaths }) => dirs.hold(cwd, version, dirPaths),
});

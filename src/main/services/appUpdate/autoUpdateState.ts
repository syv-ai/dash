import type { UpdateInfo } from 'electron-updater';
import type { AutoUpdateStatus, UpdateRelease } from '@shared/autoUpdate';
import { compareReleases, isPrerelease } from './releaseOrder';

/**
 * AutoUpdateService's pure state machine: updater event → status, and when a
 * check is worth running. electron-updater announces the same update on every
 * check, so only a release newer than the one ready may change anything.
 */

/** Background checks no closer together than this. */
export const CHECK_COOLDOWN_MS = 5 * 60 * 1000;
/** A check with no reply for this long is treated as dead, so a stuck
 *  `checking` can't block the user's own "Check now" forever. */
export const CHECK_STALE_MS = 60 * 1000;
/** What GitHub's releases feed holds at most. */
const FEED_ENTRIES = 10;

export type UpdateEvent =
  | { type: 'check-started' }
  /** Found; the service downloads it if this turns the state to `downloading`.
   *  `keepsInstallable`: the updater can still install an older one meanwhile.
   *  `asked`: by a check the person ran. */
  | { type: 'available'; release: UpdateRelease; keepsInstallable: boolean; asked: boolean }
  | { type: 'not-available' }
  | { type: 'progress'; percent: number }
  /** Downloaded and handed to the platform's installer, which drops the older one. */
  | { type: 'staging' }
  | { type: 'downloaded' }
  /** Stopped so the older update can be installed. */
  | { type: 'download-cancelled' }
  | { type: 'install-failed'; message: string }
  /** A check or a download failed. */
  | { type: 'error'; message: string };

export function initialStatus(initialized: boolean): AutoUpdateStatus {
  return {
    state: 'idle',
    newest: null,
    installable: null,
    failed: null,
    staging: false,
    percent: null,
    lastCheckAt: null,
    checkStartedAt: null,
    lastError: null,
    initialized,
  };
}

/**
 * The release electron-updater found, with those it takes in from its full
 * changelog: the feed's releases past the running one, prereleases left out. A
 * changelog as long as the feed may go on past the feed's end, so it names none.
 */
export function releaseOf({
  version,
  releaseNotes,
}: Pick<UpdateInfo, 'version' | 'releaseNotes'>): UpdateRelease {
  const listed = Array.isArray(releaseNotes) ? releaseNotes : [];
  if (listed.length >= FEED_ENTRIES) return { version, includes: [] };
  const includes = listed
    .map((note) => note.version)
    .filter((v) => !isPrerelease(v) && compareReleases(v, version) < 0)
    .sort(compareReleases);
  return { version, includes };
}

function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

/** What a download that ended early leaves: the older update it was to replace,
 *  if that can still be installed; else the new one, to try again. */
function withoutDownload({
  installable,
  newest,
}: AutoUpdateStatus): Pick<AutoUpdateStatus, 'state' | 'newest'> {
  return installable ? { state: 'ready', newest: installable } : { state: 'available', newest };
}

export function reduce(
  status: AutoUpdateStatus,
  event: UpdateEvent,
  now: number,
): AutoUpdateStatus {
  const checked = { lastCheckAt: now, checkStartedAt: null };

  switch (event.type) {
    case 'check-started':
      return {
        ...status,
        // Don't drop back to "checking" over an update we already hold.
        state: status.newest ? status.state : 'checking',
        checkStartedAt: now,
        lastError: null,
      };

    case 'available': {
      if (status.state === 'downloading') return { ...status, ...checked };
      const { installable } = status;
      const { version } = event.release;
      const failed = status.failed?.version === version ? status.failed : null;
      const supersedes = !installable || compareReleases(version, installable.version) > 0;
      // Squirrel asks for an admin's password to stage an update of an app the
      // person can't write: declined, it must not ask again on every focus.
      const declined = failed?.staging && !event.asked;
      if (!supersedes || declined) return { ...status, ...checked, failed };
      return {
        ...status,
        ...checked,
        state: 'downloading',
        newest: event.release,
        installable: event.keepsInstallable ? installable : null,
        failed: null,
        percent: null,
        lastError: null,
      };
    }

    case 'not-available':
      // A check landing mid-download must not wipe the download, nor a
      // release pulled since what is already downloaded.
      if (status.state === 'downloading') return { ...status, ...checked };
      if (status.state === 'ready') return { ...status, ...checked, failed: null };
      return { ...status, ...checked, state: 'idle', newest: null, failed: null, percent: null };

    case 'progress':
      // One can still come after its download was cancelled.
      if (status.state !== 'downloading') return status;
      return { ...status, percent: clampPercent(event.percent) };

    case 'staging':
      if (status.state !== 'downloading') return status;
      return { ...status, installable: null, staging: true, percent: 100 };

    case 'downloaded':
      if (status.state !== 'downloading') return status;
      return {
        ...status,
        state: 'ready',
        installable: status.newest,
        staging: false,
        percent: null,
      };

    case 'download-cancelled':
      if (status.state !== 'downloading') return status;
      return { ...status, ...withoutDownload(status), staging: false, percent: null };

    case 'install-failed':
      return { ...status, lastError: event.message };

    case 'error': {
      if (status.state === 'downloading') {
        const { newest, staging } = status;
        return {
          ...status,
          ...checked,
          ...withoutDownload(status),
          failed: newest && { version: newest.version, error: event.message, staging },
          staging: false,
          percent: null,
        };
      }
      const state = status.state === 'checking' ? 'idle' : status.state;
      return { ...status, ...checked, state, lastError: event.message };
    }
  }
}

/**
 * Whether to actually run a check now. A `user` check bypasses the cooldown —
 * someone is watching a button — but nothing bypasses a running check or
 * download. An update that is ready, or whose download failed, is checked
 * past: a newer release replaces the first, and the second downloads again.
 */
export function shouldCheck(
  status: AutoUpdateStatus,
  source: 'user' | 'background',
  now: number,
): boolean {
  if (!status.initialized || status.state === 'downloading') return false;
  if (status.checkStartedAt !== null) return now - status.checkStartedAt >= CHECK_STALE_MS;
  if (source === 'user') return true;
  return status.lastCheckAt === null || now - status.lastCheckAt >= CHECK_COOLDOWN_MS;
}

import { create } from 'zustand';
import { ipc, type Unsubscribe } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { bundledNotes, compareVersions, notesSince, type ReleaseNote } from './releaseNotes';

/** The What's-new dialog while it shows: the running version and the notes it lists. */
export const useWhatsNew = create<{ shown: { version: string; notes: ReleaseNote[] } | null }>(
  () => ({ shown: null }),
);

/** Settings › Updates' "What's new": the running version's notes. */
export function openWhatsNew(version: string): void {
  useWhatsNew.setState({ shown: { version, notes: notesSince(version, undefined, bundledNotes) } });
}

export function closeWhatsNew(): void {
  useWhatsNew.setState({ shown: null });
}

/**
 * On the first launch after an update, the What's-new dialog with the notes
 * since the last version shown (a setting, so a manual .dmg update counts too).
 * The version is recorded even when `updates` is muted, so a muted person
 * isn't asked again on every launch. A fresh install catches up silently; with
 * no notes bundled for those versions, nothing opens.
 */
export function offerWhatsNew(): Unsubscribe {
  let cancelled = false;
  void ipc()
    .invoke('app:getVersion')
    .then((resp) => {
      const current = resp.success ? resp.data : '';
      if (cancelled || !current) return;
      const settings = useSettings.getState();
      const since = settings.lastSeenReleaseNotesVersion;
      if (since === undefined) return settings.setLastSeenReleaseNotesVersion(current);
      if (compareVersions(current, since) !== 1) return;
      settings.setLastSeenReleaseNotesVersion(current);
      const notes = notesSince(current, since, bundledNotes);
      if (settings.updateNotificationsEnabled && notes.length > 0) {
        useWhatsNew.setState({ shown: { version: current, notes } });
      }
    });
  return () => {
    cancelled = true;
  };
}

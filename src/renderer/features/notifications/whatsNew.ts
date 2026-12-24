import { create } from 'zustand';
import { compareVersions } from '@shared/versions';
import { ipc, type Unsubscribe } from '@renderer/platform';
import { useSettings } from '@renderer/state/settings';
import { bundledNotes, notesSince, releaseJump, type ReleaseNote } from './releaseNotes';

interface ShownNotes {
  /** The running version. */
  version: string;
  notes: ReleaseNote[];
  /** What an update past more than one release covered (`releaseJump`). */
  jump?: string;
}

/** The What's-new dialog while it shows. */
export const useWhatsNew = create<{ shown: ShownNotes | null }>(() => ({ shown: null }));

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
        useWhatsNew.setState({
          shown: { version: current, notes, jump: releaseJump(current, since, bundledNotes) },
        });
      }
    });
  return () => {
    cancelled = true;
  };
}

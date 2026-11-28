import { Sparkles } from 'lucide-react';
import { useSettings } from '@renderer/state/settings';
import { ipc, toast, type Unsubscribe } from '@renderer/platform';
import { normalizeVersion, releaseUrl, shouldShowReleaseNotes } from './releaseNotes';

/**
 * On the first launch after an update, a once-per-version toast linking to
 * that version's release notes. "After an update" compares the running
 * version with the last one the person was shown (a setting), so a manual
 * .dmg update counts too. A fresh install catches up silently, and the
 * version is recorded even when the toast is muted, so a muted person isn't
 * asked again on every launch.
 */
export function offerReleaseNotes(): Unsubscribe {
  let cancelled = false;
  void ipc()
    .getAppVersion()
    .then((current) => {
      if (cancelled || !current) return;
      const { lastSeenReleaseNotesVersion, setLastSeenReleaseNotesVersion } =
        useSettings.getState();
      if (lastSeenReleaseNotesVersion === undefined) {
        setLastSeenReleaseNotesVersion(current);
        return;
      }
      if (!shouldShowReleaseNotes(current, lastSeenReleaseNotesVersion)) return;
      // Seen even when muted: the `updates` topic mutes the toast itself.
      setLastSeenReleaseNotesVersion(current);
      toast.offer(`Dash updated to v${normalizeVersion(current)}`, {
        icon: Sparkles,
        key: 'release-notes',
        topic: 'updates',
        action: {
          label: 'Release notes',
          onClick: () => void ipc().openExternal(releaseUrl(current)),
        },
      });
    });
  return () => {
    cancelled = true;
  };
}

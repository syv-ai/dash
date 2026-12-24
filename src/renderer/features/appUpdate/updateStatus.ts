import type { AutoUpdateStatus, FailedUpdate, UpdateRelease } from '@shared/autoUpdate';
import { plural } from '@renderer/lib';

/** A Dash version as its release is tagged: `v0.16.1`. */
export const versionTag = (version: string): string => `v${version}`;

/** An update by its version tag, or `fallback` while there is none to name. */
export function updateName(release: UpdateRelease | null, fallback = 'Update'): string {
  return release ? versionTag(release.version) : fallback;
}

/** Past this many, the releases an update includes are counted, not named. */
const NAMED_RELEASES = 3;

/** Which releases past the running one an update takes in, or null for none (or not known). */
export function includesLine(release: UpdateRelease | null): string | null {
  const includes = release?.includes ?? [];
  if (includes.length === 0) return null;
  if (includes.length > NAMED_RELEASES) {
    return `Includes ${plural(includes.length, 'earlier release')}`;
  }
  const last = includes.at(-1);
  const rest = includes.slice(0, -1).join(', ');
  return `Includes ${rest ? `${rest} and ${last}` : last}`;
}

/** An update that never became ready, by its version and what failed. */
export function failureLine({ version, staging }: FailedUpdate): string {
  return `${versionTag(version)} could not be ${staging ? 'installed' : 'downloaded'}`;
}

/** What the restart button says: an update other than the newest is named, as it isn't the one shown. */
export function restartLabel({ state, installable }: AutoUpdateStatus): string {
  return state === 'ready' ? 'Restart to update' : `Restart into ${updateName(installable)}`;
}

/** One line summarising where the updater has got to, failures included. */
export function updateHeadline(status: AutoUpdateStatus | null): string {
  if (!status) return 'Loading…';
  if (!status.initialized) return 'Updates are unavailable in this build';

  switch (status.state) {
    case 'ready':
      return `${updateName(status.newest)} ready to install`;
    case 'available':
      return `${updateName(status.newest)} available`;
    case 'downloading':
      return `Downloading ${updateName(status.newest, 'update')}…`;
    case 'checking':
      return 'Checking for updates…';
    case 'idle':
      return status.lastError ? 'Last check failed' : 'You’re up to date';
  }
}

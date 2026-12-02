import type { AutoUpdateStatus } from '@shared/autoUpdate';

/** A Dash version as its release is tagged: `v0.16.1`. */
export const versionTag = (version: string): string => `v${version}`;

/** The update the updater found, by its version tag, or `fallback` while it names none. */
export function updateName(version: string | null, fallback = 'Update'): string {
  return version ? versionTag(version) : fallback;
}

/** One line summarising where the updater has got to, failures included. */
export function updateHeadline(status: AutoUpdateStatus | null): string {
  if (!status) return 'Loading…';
  if (!status.initialized) return 'Updates are unavailable in this build';

  switch (status.state) {
    case 'ready':
      return `${updateName(status.availableVersion)} ready to install`;
    case 'available':
      return `${updateName(status.availableVersion)} available`;
    case 'downloading':
      return 'Downloading update…';
    case 'checking':
      return 'Checking for updates…';
    case 'idle':
      return status.lastError ? 'Last check failed' : 'You’re up to date';
  }
}

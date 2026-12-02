import { versionTag } from './updateStatus';

/** Dash's GitHub releases: each version's notes, and the downloads. */
export const RELEASES_URL = 'https://github.com/syv-ai/dash/releases';

/** One version's release page. */
export const releaseUrl = (version: string): string => `${RELEASES_URL}/tag/${versionTag(version)}`;

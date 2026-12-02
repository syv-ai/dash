import { versionTag } from './updateStatus';
import { DASH_REPO_URL } from '@shared/urls';

/** Dash's GitHub releases: each version's notes, and the downloads. */
export const RELEASES_URL = `${DASH_REPO_URL}/releases`;

/** One version's release page. */
export const releaseUrl = (version: string): string => `${RELEASES_URL}/tag/${versionTag(version)}`;

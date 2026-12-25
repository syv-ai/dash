import { app } from 'electron';
import { caught } from '@shared/caught';

const LATEST_RELEASE = 'https://api.github.com/repos/syv-ai/dash/releases/latest';

let devVersion: Promise<string> | null = null;

async function fetchDevVersion(): Promise<string> {
  try {
    const response = await fetch(LATEST_RELEASE, {
      headers: { 'User-Agent': 'dash-app', Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) {
      const { tag_name } = (await response.json()) as { tag_name?: string };
      const tag = (tag_name ?? '').replace(/^v/, '').trim();
      if (tag) return `${tag}.DEV`;
    }
  } catch (err) {
    // Offline or rate-limited: the local version below.
    caught('appUpdate.latestRelease', err);
  }
  return `${app.getVersion()}.DEV`;
}

/**
 * The version Dash shows. A dev run shows the latest published one plus
 * `.DEV`, so it reads as what a packaged user sees; fetched once a run, as
 * GitHub's API is rate-limited and the answer doesn't change mid-run.
 */
export function displayVersion(): Promise<string> {
  if (app.isPackaged) return Promise.resolve(app.getVersion());
  devVersion ??= fetchDevVersion();
  return devVersion;
}

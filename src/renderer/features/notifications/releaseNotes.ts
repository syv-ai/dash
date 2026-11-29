// The release notes bundled into the renderer, and which of them the What's-new
// dialog shows.

const RELEASE_TAG_BASE = 'https://github.com/syv-ai/dash/releases/tag';

export interface ReleaseNote {
  version: string;
  /** Markdown: "What changed" and "What you do now". */
  text: string;
}

/** `release-notes/<version>.md` at the repo root, bundled into the renderer;
 *  only version-named files, so `unreleased.md` stays out of the app. */
export const bundledNotes: ReleaseNote[] = Object.entries(
  import.meta.glob<string>('../../../../release-notes/[0-9]*.md', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
).map(([path, text]) => ({ version: path.slice(path.lastIndexOf('/') + 1, -'.md'.length), text }));

/** Parse a version into [major, minor, patch]. Tolerates a leading `v`, a
 *  pre-release/build suffix (`-beta.1`, `+build`), and the dev `.DEV` marker
 *  (a 4th dotted segment, simply ignored). Missing or non-numeric parts → 0. */
function parseVersion(version: string): [number, number, number] {
  const core = version.replace(/^v/i, '').split(/[-+]/)[0]!;
  const parts = core.split('.');
  const at = (i: number) => {
    const n = parseInt(parts[i] ?? '', 10);
    return Number.isNaN(n) ? 0 : n;
  };
  return [at(0), at(1), at(2)];
}

/** The clean `major.minor.patch` form, dropping any `v` prefix or suffix. */
export function normalizeVersion(version: string): string {
  const [major, minor, patch] = parseVersion(version);
  return `${major}.${minor}.${patch}`;
}

/** -1 / 0 / 1 by semantic precedence of the numeric core. Pre-release
 *  suffixes are ignored: `0.14.0-beta.1` equals `0.14.0`. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i]! > pb[i]!) return 1;
    if (pa[i]! < pb[i]!) return -1;
  }
  return 0;
}

/** The notes of every version after `since` up to `current`, newest first;
 *  only `current`'s without `since`. Versions with no notes are skipped. */
export function notesSince(
  current: string,
  since: string | undefined,
  notes: readonly ReleaseNote[],
): ReleaseNote[] {
  const shown = ({ version }: ReleaseNote) =>
    since
      ? compareVersions(version, since) === 1 && compareVersions(version, current) <= 0
      : compareVersions(version, current) === 0;
  return notes.filter(shown).sort((a, b) => compareVersions(b.version, a.version));
}

/** GitHub release page for a version, e.g. `…/releases/tag/v0.13.0`. */
export function releaseUrl(version: string): string {
  return `${RELEASE_TAG_BASE}/v${normalizeVersion(version)}`;
}

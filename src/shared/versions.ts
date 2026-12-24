/** [major, minor, patch], tolerating a `v`, a `-beta.1`/`+build` suffix and the
 *  dev `.DEV` segment; missing or non-numeric parts → 0. */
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

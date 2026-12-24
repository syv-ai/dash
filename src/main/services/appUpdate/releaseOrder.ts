import { compareVersions } from '@shared/versions';

/** `0.36.0-beta.1` → `['beta', '1']`; empty for a full release. A build suffix (`+…`) has no rank. */
const prerelease = (version: string): string[] => {
  const [, tag] = /^[^-+]*-([^+]+)/.exec(version) ?? [];
  return tag ? tag.split('.') : [];
};

export const isPrerelease = (version: string): boolean => prerelease(version).length > 0;

function compareIdentifiers(a: string, b: string): number {
  const [na, nb] = [a, b].map((id) => (/^\d+$/.test(id) ? Number(id) : null));
  if (na != null && nb != null) return na - nb;
  if (na != null) return -1;
  if (nb != null) return 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/**
 * Semver's order, the prerelease part included, as electron-updater ranks
 * releases: below zero when `a` comes first. `compareVersions` leaves that part
 * out, as What's new shows a prerelease the notes of its release.
 */
export function compareReleases(a: string, b: string): number {
  const core = compareVersions(a, b);
  if (core !== 0) return core;
  const [pa, pb] = [prerelease(a), prerelease(b)];
  if (pa.length === 0 || pb.length === 0) return pb.length - pa.length;
  for (let i = 0; i < Math.min(pa.length, pb.length); i++) {
    const order = compareIdentifiers(pa[i]!, pb[i]!);
    if (order !== 0) return order;
  }
  return pa.length - pb.length;
}

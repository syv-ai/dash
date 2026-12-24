import { expect, it } from 'vitest';
import { compareReleases } from '../releaseOrder';

it("follows semver's order, prerelease part included", () => {
  // The order semver.org gives as its example (item 11).
  const ordered = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
    '1.0.1',
  ];
  expect([...ordered].reverse().sort(compareReleases)).toEqual(ordered);
  expect(compareReleases('v1.0.0', '1.0.0+build-5')).toBe(0);
});

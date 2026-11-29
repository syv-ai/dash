import { describe, it, expect } from 'vitest';
import {
  bundledNotes,
  compareVersions,
  normalizeVersion,
  notesSince,
  releaseUrl,
} from '../releaseNotes';

describe('compareVersions', () => {
  it('orders by major, then minor, then patch', () => {
    expect(compareVersions('1.0.0', '0.9.9')).toBe(1);
    expect(compareVersions('0.13.0', '0.12.9')).toBe(1);
    expect(compareVersions('0.13.1', '0.13.0')).toBe(1);
    expect(compareVersions('0.13.0', '0.13.1')).toBe(-1);
    expect(compareVersions('0.13.0', '0.13.0')).toBe(0);
  });

  it('tolerates a leading v and the .DEV / pre-release suffix', () => {
    expect(compareVersions('v0.13.0', '0.13.0')).toBe(0);
    expect(compareVersions('0.13.0.DEV', '0.13.0')).toBe(0);
    expect(compareVersions('0.14.0-beta.1', '0.13.0')).toBe(1);
  });

  it('treats missing or malformed parts as 0', () => {
    expect(compareVersions('0.13', '0.13.0')).toBe(0);
    expect(compareVersions('garbage', '0.0.0')).toBe(0);
    expect(compareVersions('1', '0.99.99')).toBe(1);
  });
});

describe('normalizeVersion', () => {
  it('strips the v prefix and any suffix to a clean major.minor.patch', () => {
    expect(normalizeVersion('v0.13.0')).toBe('0.13.0');
    expect(normalizeVersion('0.13.0.DEV')).toBe('0.13.0');
    expect(normalizeVersion('0.14.0-beta.1')).toBe('0.14.0');
    expect(normalizeVersion('0.13')).toBe('0.13.0');
  });
});

describe('notesSince', () => {
  const notes = ['0.24.0', '0.26.0', '0.25.0', '0.27.0'].map((version) => ({
    version,
    text: `notes ${version}`,
  }));
  const versions = (current: string, since?: string) =>
    notesSince(current, since, notes).map((n) => n.version);

  it('takes every version after the last seen up to the running one, newest first', () => {
    expect(versions('0.26.0', '0.23.0')).toEqual(['0.26.0', '0.25.0', '0.24.0']);
    expect(versions('0.26.0', '0.25.0')).toEqual(['0.26.0']);
  });

  it('skips versions with no notes and holds nothing when none are bundled', () => {
    expect(versions('0.26.1', '0.25.5')).toEqual(['0.26.0']);
    expect(versions('0.28.1', '0.28.0')).toEqual([]);
  });

  it("takes only the running version's without a last seen (Settings' reopen)", () => {
    expect(versions('0.25.0')).toEqual(['0.25.0']);
    expect(versions('0.25.0.DEV')).toEqual(['0.25.0']);
    expect(versions('0.28.0')).toEqual([]);
  });
});

describe('releaseUrl', () => {
  it('builds the GitHub release tag URL with a normalized version', () => {
    expect(releaseUrl('0.13.0')).toBe('https://github.com/syv-ai/dash/releases/tag/v0.13.0');
    expect(releaseUrl('v0.13.0')).toBe('https://github.com/syv-ai/dash/releases/tag/v0.13.0');
    expect(releaseUrl('0.13.0.DEV')).toBe('https://github.com/syv-ai/dash/releases/tag/v0.13.0');
  });
});

describe('the bundled notes', () => {
  it('are only the version-named files, never unreleased.md', () => {
    expect(bundledNotes.map((n) => n.version).filter((v) => !/^\d+\.\d+\.\d+$/.test(v))).toEqual(
      [],
    );
  });

  it('hold no TODO', () => {
    expect(bundledNotes.filter((n) => n.text.includes('TODO')).map((n) => n.version)).toEqual([]);
  });
});

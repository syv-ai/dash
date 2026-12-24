import { describe, expect, it } from 'vitest';
import { compareVersions, normalizeVersion } from '../versions';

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

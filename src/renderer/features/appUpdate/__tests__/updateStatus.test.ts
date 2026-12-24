import { describe, it, expect } from 'vitest';
import { failureLine, includesLine, updateHeadline } from '../updateStatus';
import type { AutoUpdateStatus } from '@shared/autoUpdate';

function status(over: Partial<AutoUpdateStatus> = {}): AutoUpdateStatus {
  return {
    state: 'idle',
    newest: null,
    installable: null,
    failed: null,
    staging: false,
    percent: null,
    lastCheckAt: null,
    checkStartedAt: null,
    lastError: null,
    initialized: true,
    ...over,
  };
}

describe('updateHeadline', () => {
  it('waits quietly until main has answered', () => {
    expect(updateHeadline(null)).toBe('Loading…');
  });

  it('says so in builds without an updater', () => {
    expect(updateHeadline(status({ initialized: false }))).toBe(
      'Updates are unavailable in this build',
    );
  });

  it('names the version once one is known', () => {
    expect(
      updateHeadline(status({ state: 'available', newest: { version: '0.16.1', includes: [] } })),
    ).toBe('v0.16.1 available');
    expect(
      updateHeadline(status({ state: 'ready', newest: { version: '0.16.1', includes: [] } })),
    ).toBe('v0.16.1 ready to install');
  });

  it('falls back when the version is missing', () => {
    expect(updateHeadline(status({ state: 'ready' }))).toBe('Update ready to install');
    expect(updateHeadline(status({ state: 'available' }))).toBe('Update available');
  });

  it('reports progress and checking', () => {
    expect(updateHeadline(status({ state: 'downloading' }))).toBe('Downloading update…');
    expect(updateHeadline(status({ state: 'checking' }))).toBe('Checking for updates…');
  });

  // The old UI showed "You're up to date" after a failed check, which is how a
  // broken updater stayed invisible.
  it('does not claim to be up to date after a failed check', () => {
    expect(updateHeadline(status())).toBe('You’re up to date');
    expect(updateHeadline(status({ lastError: 'HTTP 404' }))).toBe('Last check failed');
  });
});

describe('includesLine', () => {
  const line = (...includes: string[]) => includesLine({ version: '0.36.0', includes });

  it('names a few releases, oldest first', () => {
    expect(line('0.35.0')).toBe('Includes 0.35.0');
    expect(line('0.35.0', '0.35.1')).toBe('Includes 0.35.0 and 0.35.1');
    expect(line('0.34.0', '0.35.0', '0.35.1')).toBe('Includes 0.34.0, 0.35.0 and 0.35.1');
  });

  it('counts many, and says nothing of none', () => {
    expect(line('0.33.0', '0.34.0', '0.35.0', '0.35.1')).toBe('Includes 4 earlier releases');
    expect(line()).toBeNull();
    expect(includesLine(null)).toBeNull();
  });
});

it('says whether a failed update got as far as the installer', () => {
  const failed = { version: '0.36.0', error: 'x' };
  expect(failureLine({ ...failed, staging: false })).toBe('v0.36.0 could not be downloaded');
  expect(failureLine({ ...failed, staging: true })).toBe('v0.36.0 could not be installed');
});

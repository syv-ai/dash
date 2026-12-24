import { describe, it, expect } from 'vitest';
import {
  CHECK_COOLDOWN_MS,
  CHECK_STALE_MS,
  initialStatus,
  reduce,
  releaseOf,
  shouldCheck,
  type UpdateEvent,
} from '../autoUpdateState';
import type { AutoUpdateStatus } from '@shared/autoUpdate';

const T0 = 1_700_000_000_000;

/** A release found: by a background check, on an updater that keeps an older one installable (macOS). */
const found = (
  version: string,
  { includes = [] as string[], keepsInstallable = true, asked = false } = {},
): UpdateEvent => ({
  type: 'available',
  release: { version, includes },
  keepsInstallable,
  asked,
});

/** Replay a sequence of events from a fresh status, one tick apart. */
function replay(events: UpdateEvent[], initialized = true): AutoUpdateStatus {
  return events.reduce(
    (status, event, i) => reduce(status, event, T0 + i * 1000),
    initialStatus(initialized),
  );
}

describe('reduce', () => {
  it('walks the happy path: check → downloading → ready', () => {
    const status = replay([
      { type: 'check-started' },
      found('0.16.1'),
      { type: 'progress', percent: 42 },
      { type: 'downloaded' },
    ]);
    expect(status.state).toBe('ready');
    expect(status.newest?.version).toBe('0.16.1');
    expect(status.installable).toEqual(status.newest);
  });

  it('records when a check finished, whatever the outcome', () => {
    expect(replay([{ type: 'check-started' }, { type: 'not-available' }]).lastCheckAt).toBe(
      T0 + 1000,
    );
    expect(replay([{ type: 'check-started' }, found('1.0.0')]).lastCheckAt).toBe(T0 + 1000);
    expect(
      replay([{ type: 'check-started' }, { type: 'error', message: 'boom' }]).lastCheckAt,
    ).toBe(T0 + 1000);
  });

  // The regression that made "update available" stack forever: a background
  // check landing mid-download must not discard the download.
  it('does not let a late not-available wipe an in-flight download', () => {
    const status = replay([
      { type: 'check-started' },
      found('0.16.1'),
      { type: 'progress', percent: 70 },
      { type: 'not-available' },
    ]);
    expect(status.state).toBe('downloading');
    expect(status.percent).toBe(70);
    expect(status.newest?.version).toBe('0.16.1');
  });

  it('keeps a downloaded update when a later check finds nothing', () => {
    const status = replay([
      found('0.16.1'),
      { type: 'downloaded' },
      { type: 'check-started' },
      { type: 'not-available' },
    ]);
    expect(status.state).toBe('ready');
  });

  it('drops an update whose download failed once a check finds it gone', () => {
    const status = replay([
      { type: 'check-started' },
      found('0.16.1'),
      { type: 'error', message: 'download died' },
      { type: 'check-started' },
      { type: 'not-available' },
    ]);
    expect(status).toMatchObject({ state: 'idle', newest: null });
  });

  it('leaves a failed download retryable and a failed check quiet', () => {
    const downloadFailed = replay([
      found('0.16.1'),
      { type: 'progress', percent: 30 },
      { type: 'error', message: 'network' },
    ]);
    expect(downloadFailed.state).toBe('available');
    expect(downloadFailed.failed).toEqual({
      version: '0.16.1',
      error: 'network',
      staging: false,
    });
    expect(downloadFailed.percent).toBeNull();

    const checkFailed = replay([{ type: 'check-started' }, { type: 'error', message: '404' }]);
    expect(checkFailed.state).toBe('idle');
    expect(checkFailed.lastError).toBe('404');
  });

  it('clears the last error when the next check starts', () => {
    const status = replay([
      { type: 'check-started' },
      { type: 'error', message: 'boom' },
      { type: 'check-started' },
    ]);
    expect(status.lastError).toBeNull();
    expect(status.state).toBe('checking');
  });

  it('never re-enters checking over an update already in hand', () => {
    const status = replay([found('0.16.1'), { type: 'downloaded' }, { type: 'check-started' }]);
    expect(status.state).toBe('ready');
  });

  it('clamps nonsense progress values', () => {
    const at = (percent: number) => replay([found('1.0.0'), { type: 'progress', percent }]).percent;
    expect([-5, 140, Number.NaN, 42.6].map(at)).toEqual([0, 100, 0, 43]);
  });
});

describe('reduce, on a release newer than the one ready', () => {
  const ready = [
    found('0.35.0', { includes: ['0.34.1'] }),
    { type: 'downloaded' },
  ] as UpdateEvent[];

  it('replaces it, with what the new one includes', () => {
    const status = replay([
      ...ready,
      { type: 'check-started' },
      found('0.36.0', { includes: ['0.34.1', '0.35.0'] }),
      { type: 'progress', percent: 10 },
      { type: 'staging' },
      { type: 'downloaded' },
    ]);
    const newest = { version: '0.36.0', includes: ['0.34.1', '0.35.0'] };
    expect(status).toMatchObject({ state: 'ready', newest, installable: newest });
  });

  it('changes nothing but the check time when a check finds the same or an older one', () => {
    for (const version of ['0.35.0', '0.34.1']) {
      const status = replay([...ready, { type: 'check-started' }, found(version)]);
      expect(status).toEqual({ ...replay(ready), lastCheckAt: T0 + 3000 });
    }
  });

  it('keeps the older one installable while the new one downloads, until it is staged', () => {
    const downloading = [
      ...ready,
      found('0.36.0'),
      { type: 'progress', percent: 50 },
    ] as UpdateEvent[];
    expect(replay(downloading)).toMatchObject({
      state: 'downloading',
      newest: { version: '0.36.0' },
      installable: { version: '0.35.0' },
    });
    expect(replay([...downloading, { type: 'staging' }])).toMatchObject({
      state: 'downloading',
      installable: null,
    });
  });

  it('goes back to the older one when the new download fails, and checks again later', () => {
    const status = replay([...ready, found('0.36.0'), { type: 'error', message: 'network' }]);
    expect(status).toMatchObject({
      state: 'ready',
      newest: { version: '0.35.0', includes: ['0.34.1'] },
      installable: { version: '0.35.0' },
      failed: { version: '0.36.0', error: 'network', staging: false },
      lastError: null,
    });
    expect(shouldCheck(status, 'background', status.lastCheckAt! + CHECK_COOLDOWN_MS)).toBe(true);
    expect(reduce(status, found('0.36.0'), T0).state).toBe('downloading');
  });

  it('offers no older one where the updater drops it, failed download included', () => {
    const gone = [...ready, found('0.36.0', { keepsInstallable: false })];
    expect(replay(gone).installable).toBeNull();
    expect(replay([...gone, { type: 'error', message: 'network' }])).toMatchObject({
      state: 'available',
      newest: { version: '0.36.0' },
      installable: null,
    });
  });

  it('offers no older one when staging the new one fails', () => {
    const status = replay([
      ...ready,
      found('0.36.0'),
      { type: 'staging' },
      { type: 'error', message: 'signature' },
    ]);
    expect(status).toMatchObject({ state: 'available', installable: null });
  });

  it('stages a version again after it failed only when asked, or for a newer one', () => {
    const status = replay([
      found('0.36.0'),
      { type: 'staging' },
      { type: 'error', message: 'not authorized' },
      { type: 'check-started' },
    ]);
    const again = reduce(status, found('0.36.0'), T0);
    expect(again).toMatchObject({
      state: 'available',
      failed: { version: '0.36.0', error: 'not authorized', staging: true },
      checkStartedAt: null,
    });
    expect(reduce(status, found('0.36.0', { asked: true }), T0).state).toBe('downloading');
    expect(reduce(status, found('0.36.1'), T0).state).toBe('downloading');
  });

  it('keeps a newer download going, or the older update ready, when an install fails', () => {
    const downloading = replay([...ready, found('0.36.0'), { type: 'progress', percent: 50 }]);
    expect(reduce(downloading, { type: 'install-failed', message: 'locked' }, T0)).toEqual({
      ...downloading,
      lastError: 'locked',
    });
  });

  it('goes back to the older one when its download is cancelled, late events ignored', () => {
    const cancelled = replay([...ready, found('0.36.0'), { type: 'download-cancelled' }]);
    expect(cancelled).toMatchObject({
      state: 'ready',
      newest: { version: '0.35.0' },
      failed: null,
    });
    expect(reduce(cancelled, { type: 'progress', percent: 90 }, T0)).toEqual(cancelled);
    expect(reduce(cancelled, { type: 'staging' }, T0)).toEqual(cancelled);
  });

  it('replaces a prerelease with its release', () => {
    const status = replay([found('0.36.0-beta.2'), { type: 'downloaded' }]);
    expect(reduce(status, found('0.36.0'), T0).state).toBe('downloading');
    expect(reduce(status, found('0.36.0-beta.10'), T0).state).toBe('downloading');
    expect(reduce(status, found('0.36.0-beta.1'), T0).state).toBe('ready');
  });

  it('keeps the ready one through a check that fails', () => {
    const status = replay([
      ...ready,
      { type: 'check-started' },
      { type: 'error', message: 'offline' },
    ]);
    expect(status).toMatchObject({
      state: 'ready',
      installable: { version: '0.35.0' },
      lastError: 'offline',
    });
  });
});

describe('releaseOf', () => {
  const notes = (...versions: string[]) => versions.map((version) => ({ version, note: null }));

  it('names the releases before it in the changelog, oldest first', () => {
    expect(
      releaseOf({ version: '0.36.0', releaseNotes: notes('0.36.0', '0.35.1', '0.35.0') }),
    ).toEqual({ version: '0.36.0', includes: ['0.35.0', '0.35.1'] });
    expect(releaseOf({ version: '0.36.0', releaseNotes: notes('0.36.0') }).includes).toEqual([]);
  });

  it('leaves prereleases out', () => {
    expect(
      releaseOf({ version: '0.36.0', releaseNotes: notes('0.36.0', '0.36.0-beta.1', '0.35.0') })
        .includes,
    ).toEqual(['0.35.0']);
  });

  it('names none without a changelog, or when the feed may end before the running version', () => {
    expect(releaseOf({ version: '0.36.0', releaseNotes: 'text' }).includes).toEqual([]);
    expect(releaseOf({ version: '0.36.0', releaseNotes: null }).includes).toEqual([]);
    const full = notes(...Array.from({ length: 10 }, (_, i) => `0.36.${9 - i}`));
    expect(releaseOf({ version: '0.36.9', releaseNotes: full }).includes).toEqual([]);
  });
});

describe('shouldCheck', () => {
  it('never checks when the updater is not wired up', () => {
    expect(shouldCheck(initialStatus(false), 'user', T0)).toBe(false);
    expect(shouldCheck(initialStatus(false), 'background', T0)).toBe(false);
  });

  it('runs a first background check immediately', () => {
    expect(shouldCheck(initialStatus(true), 'background', T0)).toBe(true);
  });

  it('refuses to check while an update downloads', () => {
    const status = replay([found('1.0.0'), { type: 'progress', percent: 10 }]);
    expect(shouldCheck(status, 'background', T0 + 10 * CHECK_COOLDOWN_MS)).toBe(false);
    expect(shouldCheck(status, 'user', T0 + 10 * CHECK_COOLDOWN_MS)).toBe(false);
  });

  it('goes on checking, on the cooldown, once an update is ready', () => {
    const status = replay([found('1.0.0'), { type: 'downloaded' }]);
    expect(shouldCheck(status, 'background', status.lastCheckAt! + 1000)).toBe(false);
    expect(shouldCheck(status, 'background', status.lastCheckAt! + CHECK_COOLDOWN_MS)).toBe(true);
  });

  it('retries a failed download: a user check at once, a background one after the cooldown', () => {
    const status = replay([
      { type: 'check-started' },
      found('1.0.0'),
      { type: 'progress', percent: 40 },
      { type: 'error', message: 'net::ERR_CONNECTION_RESET' },
    ] as UpdateEvent[]);
    expect(status.state).toBe('available');
    const justAfter = status.lastCheckAt! + 1000;
    expect(shouldCheck(status, 'user', justAfter)).toBe(true);
    expect(shouldCheck(status, 'background', justAfter)).toBe(false);
    expect(shouldCheck(status, 'background', status.lastCheckAt! + CHECK_COOLDOWN_MS)).toBe(true);
    const retrying = reduce(status, { type: 'check-started' }, justAfter);
    expect(shouldCheck(retrying, 'user', justAfter)).toBe(false);
  });

  it('holds background checks to the cooldown but lets a user check through', () => {
    const status = replay([{ type: 'check-started' }, { type: 'not-available' }]);
    const justAfter = status.lastCheckAt! + 1000;
    expect(shouldCheck(status, 'background', justAfter)).toBe(false);
    expect(shouldCheck(status, 'user', justAfter)).toBe(true);
    expect(shouldCheck(status, 'background', status.lastCheckAt! + CHECK_COOLDOWN_MS)).toBe(true);
  });

  it('blocks overlapping checks until the in-flight one goes stale, an update ready or not', () => {
    for (const before of [[], [found('1.0.0'), { type: 'downloaded' }]] as UpdateEvent[][]) {
      const status = replay([...before, { type: 'check-started' }]);
      const started = status.checkStartedAt!;
      expect(shouldCheck(status, 'user', started + 1000)).toBe(false);
      expect(shouldCheck(status, 'background', started + 1000)).toBe(false);
      expect(shouldCheck(status, 'user', started + CHECK_STALE_MS)).toBe(true);
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hostPane, type HostedSession, type PaneSink } from '../paneHost';
import { OVERLAY_MIN_MS, RestartOverlay } from '../restartOverlay';

/*
 * An agent pane hosting its session: the callbacks it registers, its
 * teardown, and the restart overlay those callbacks drive.
 */

/** A session that records what the pane registered and fires it on demand. */
function fakeSession() {
  const calls: string[] = [];
  const cb: {
    restarting: (() => void) | null;
    ready: (() => void) | null;
    detached: ((info: unknown) => void) | null;
    find: (() => void) | null;
  } = { restarting: null, ready: null, detached: null, find: null };
  const session = {
    calls,
    cb,
    onRestarting: vi.fn((fn: (() => void) | null) => {
      calls.push(fn ? 'onRestarting' : 'onRestarting(null)');
      cb.restarting = fn;
    }),
    onReady: vi.fn((fn: (() => void) | null) => {
      calls.push(fn ? 'onReady' : 'onReady(null)');
      cb.ready = fn;
    }),
    onDetached: vi.fn((fn: ((info: unknown) => void) | null) => {
      calls.push(fn ? 'onDetached' : 'onDetached(null)');
      cb.detached = fn;
    }),
    setOnFindKey: vi.fn((fn: (() => void) | null) => {
      calls.push(fn ? 'setOnFindKey' : 'setOnFindKey(null)');
      cb.find = fn;
    }),
    attach: vi.fn(async () => void calls.push('attach')),
  };
  return session;
}

const sink = () => ({
  overlay: vi.fn<PaneSink['overlay']>(),
  detached: vi.fn<PaneSink['detached']>(),
  findKey: vi.fn<PaneSink['findKey']>(),
});

const container = {} as HTMLElement;

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('hostPane', () => {
  it('registers the pane’s callbacks before the attach, so the attach’s restart reaches them', () => {
    const s = fakeSession();
    hostPane(s as unknown as HostedSession, container, sink(), () => {});
    expect(s.calls).toEqual(['onRestarting', 'onReady', 'onDetached', 'setOnFindKey', 'attach']);
  });

  it('forwards the session’s restart and ready to the overlay, and its detach and find to the pane', async () => {
    const s = fakeSession();
    const pane = sink();
    hostPane(s as unknown as HostedSession, container, pane, () => {});
    s.cb.restarting!();
    expect(pane.overlay).toHaveBeenLastCalledWith(true);
    s.cb.ready!();
    await vi.advanceTimersByTimeAsync(OVERLAY_MIN_MS);
    expect(pane.overlay).toHaveBeenLastCalledWith(false);
    s.cb.detached!({ exitCode: 1 });
    s.cb.find!();
    expect(pane.detached).toHaveBeenCalledWith({ exitCode: 1 });
    expect(pane.findKey).toHaveBeenCalledTimes(1);
  });

  it('unmount unregisters onRestarting/onReady and clears the hide timer', async () => {
    const s = fakeSession();
    const pane = sink();
    const detach = vi.fn(() => void s.calls.push('detach'));
    const teardown = hostPane(s as unknown as HostedSession, container, pane, detach);
    s.cb.restarting!();
    s.cb.ready!();
    s.calls.length = 0;
    teardown();
    expect(s.calls).toEqual([
      'onRestarting(null)',
      'onReady(null)',
      'setOnFindKey(null)',
      'onDetached(null)',
      'detach',
    ]);
    pane.overlay.mockClear();
    await vi.advanceTimersByTimeAsync(OVERLAY_MIN_MS);
    expect(pane.overlay).not.toHaveBeenCalled();
  });
});

describe('RestartOverlay', () => {
  it('restart shows the overlay and ready hides it, after it has shown for the minimum', async () => {
    const shown = vi.fn();
    const overlay = new RestartOverlay(shown);
    overlay.restarting();
    expect(shown).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(500);
    overlay.ready();
    await vi.advanceTimersByTimeAsync(OVERLAY_MIN_MS - 500 - 1);
    expect(shown).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toHaveBeenLastCalledWith(false);
  });

  it('a ready after the minimum hides at once', async () => {
    const shown = vi.fn();
    const overlay = new RestartOverlay(shown);
    overlay.restarting();
    await vi.advanceTimersByTimeAsync(OVERLAY_MIN_MS + 100);
    overlay.ready();
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toHaveBeenLastCalledWith(false);
  });

  it("a second restart keeps the overlay up past the first one's hide (#127)", async () => {
    const shown = vi.fn();
    const overlay = new RestartOverlay(shown);
    overlay.restarting();
    await vi.advanceTimersByTimeAsync(500);
    overlay.ready();
    overlay.restarting();
    await vi.advanceTimersByTimeAsync(OVERLAY_MIN_MS);
    expect(shown).toHaveBeenLastCalledWith(true);
  });
});

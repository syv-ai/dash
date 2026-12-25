import { setFaultSink } from '@shared/caught';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLinkHandler } from '../links';
import { attachToastHost, setToastPolicy, toast, type ToastCommand } from '../toast';
import { STICKY_OFFER_DURATION, TOAST_DURATION } from '../toastPolicy';

const action = { label: 'Use mine', onClick: () => {} };

/** A host that records what it is handed; detached after each test. */
function recordingHost() {
  const commands: ToastCommand[] = [];
  const detach = attachToastHost((c) => commands.push(c));
  const shown = () => commands.flatMap((c) => (c.type === 'show' ? [c.toast] : []));
  return { commands, shown, detach };
}

describe('platform toast', () => {
  let host: ReturnType<typeof recordingHost> | null = null;
  beforeEach(() => {
    vi.stubGlobal('window', { addEventListener: vi.fn() });
    vi.stubGlobal('document', { hasFocus: () => true });
  });
  afterEach(() => {
    host?.detach();
    host = null;
    setToastPolicy(null);
    vi.unstubAllGlobals();
  });

  it('lasts the offer duration, or until closed when sticky', () => {
    host = recordingHost();
    toast.offer('Plain', { action });
    toast.offer('Sticky', { action, sticky: true });
    expect(host.shown()[0]!.duration).toBe(TOAST_DURATION.offer);
    expect(host.shown()[1]!.duration).toBe(STICKY_OFFER_DURATION);
    expect(STICKY_OFFER_DURATION).toBe(Infinity);
  });

  it('says a failure with its error under the title, and the fix page main named', async () => {
    host = recordingHost();
    const { IpcFailure } = await import('../ipc');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const faults = vi.fn();
    setFaultSink(faults);
    const bug = new Error('port taken');
    toast.failure('Couldn’t start web', bug);
    const page = 'https://aka.ms/ado-ssh-public-key-expired' as const;
    toast.failure('Couldn’t push', new IpcFailure('key expired', 'REMOTE', page));
    expect(host.shown()).toMatchObject([
      { kind: 'error', title: 'Couldn’t start web', description: 'port taken' },
      { kind: 'error', title: 'Couldn’t push', description: 'key expired', link: page },
    ]);
    expect(host.shown()[0]).not.toHaveProperty('link');
    // Main reported what it refused.
    expect(faults.mock.calls).toEqual([['toast', bug]]);
    setFaultSink(null);
    vi.restoreAllMocks();
  });

  it('hands the host the onDismiss, under the key it collapses by', () => {
    host = recordingHost();
    const onDismiss = vi.fn();
    toast.offer('Held', { action, key: 'task-notice-t1', onDismiss });
    expect(host.shown()[0]).toMatchObject({ id: 'task-notice-t1', onDismiss });
  });

  it('toast asks the injected policy', () => {
    host = recordingHost();
    const policy = vi.fn(() => ({ updateNotifications: false }));
    setToastPolicy(policy);
    toast.offer('Update ready', { action, topic: 'updates' });
    expect(host.shown()).toEqual([]);
    policy.mockReturnValue({ updateNotifications: true });
    toast.offer('Update ready', { action, topic: 'updates' });
    expect(host.shown().map((t) => t.title)).toEqual(['Update ready']);
    expect(policy).toHaveBeenCalledTimes(2);
    // A toast with no topic is never muted.
    setToastPolicy(() => ({ updateNotifications: false }));
    toast.offer('Branch pushed', { action });
    expect(host.shown().map((t) => t.title)).toEqual(['Update ready', 'Branch pushed']);
  });

  it('without a policy toasts are shown', () => {
    host = recordingHost();
    toast.offer('Update ready', { action, topic: 'updates' });
    toast.info('Saved');
    expect(host.shown().map((t) => t.title)).toEqual(['Update ready', 'Saved']);
  });

  it('a toast raised before the host mounts is shown when it mounts', () => {
    toast.error('Push failed');
    toast.dismiss('later');
    host = recordingHost();
    expect(host.commands.map((c) => c.type)).toEqual(['show', 'dismiss']);
    expect(host.shown()[0]).toMatchObject({ kind: 'error', title: 'Push failed' });
    // Once replayed, the queue is empty: a second host is not handed them again.
    host.detach();
    host = recordingHost();
    expect(host.commands).toEqual([]);
  });

  it('turns a progress toast into its result, or dismisses it on null', async () => {
    host = recordingHost();
    await toast.progress(Promise.resolve(1), {
      loading: 'Pushing',
      success: () => ({ kind: 'success', title: 'Pushed' }),
      error: () => ({ kind: 'error', title: 'Failed' }),
    });
    await toast.progress(Promise.resolve(2), {
      loading: 'Fetching',
      success: () => null,
      error: () => ({ kind: 'error', title: 'Failed' }),
    });
    await Promise.resolve();
    const [loading, result, fetching] = host.shown();
    expect(loading).toMatchObject({ kind: 'progress', title: 'Pushing' });
    expect(result).toMatchObject({ id: loading!.id, kind: 'success', title: 'Pushed' });
    expect(fetching).toMatchObject({ kind: 'progress', title: 'Fetching' });
    expect(host.commands.at(-1)).toEqual({ type: 'dismiss', id: fetching!.id });
  });

  it("opens a toast from main's link through the links port", async () => {
    host = recordingHost();
    const opened = vi.fn(async (_url: string) => {});
    const release = setLinkHandler(opened);
    toast.fromMain({
      kind: 'info',
      title: 'Branch pushed',
      action: { type: 'openUrl', label: 'Open PR', url: 'https://example.com/pr/1' },
    });
    const [shown] = host.shown();
    expect(shown!.action).toMatchObject({ label: 'Open PR' });
    shown!.action!.onClick();
    expect(opened).toHaveBeenCalledWith('https://example.com/pr/1', undefined);
    release();
  });
});

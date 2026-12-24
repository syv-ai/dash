import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import '../remoteControl';

/* Remote control's dialog: turning it on as it opens, and the QR per link. */

let api: { 'pty:enableRemoteControl': ReturnType<typeof vi.fn> };
let rc: typeof import('../remoteControl');
let runtime: typeof import('@renderer/state/runtime');

beforeEach(async () => {
  vi.useFakeTimers();
  api = { 'pty:enableRemoteControl': vi.fn(async () => ({ success: true })) };
  (globalThis as unknown as { window: unknown }).window = { electronAPI: withChannels(api) };
  vi.resetModules();
  rc = await import('../remoteControl');
  runtime = await import('@renderer/state/runtime');
});
afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('remoteControlDialog', () => {
  it('opening it on a session with no state turns remote control on, once however often it mounts', async () => {
    const a = rc.remoteControlDialog.acquire('t1');
    a();
    const b = rc.remoteControlDialog.acquire('t1');
    await vi.advanceTimersByTimeAsync(0);
    expect(api['pty:enableRemoteControl']).toHaveBeenCalledTimes(1);
    expect(api['pty:enableRemoteControl']).toHaveBeenCalledWith('t1');
    b();
  });

  it('a session that has a state is left alone', () => {
    runtime.useRuntime.setState({
      remoteControlStates: { t1: { url: 'https://claude.ai/rc/x' } } as never,
    });
    rc.remoteControlDialog.acquire('t1')();
    expect(api['pty:enableRemoteControl']).not.toHaveBeenCalled();
  });

  it('opening it again after it closed asks again', async () => {
    rc.remoteControlDialog.acquire('t1')();
    await vi.advanceTimersByTimeAsync(0);
    rc.remoteControlDialog.acquire('t1')();
    expect(api['pty:enableRemoteControl']).toHaveBeenCalledTimes(2);
  });
});

it('closes the dialog and says why when main refuses to turn it on', async () => {
  const { useUi } = await import('@renderer/state/ui');
  const { toast } = await import('@renderer/platform');
  const failure = vi.spyOn(toast, 'failure').mockReturnValue(undefined as never);
  api['pty:enableRemoteControl'].mockResolvedValue({ success: false, error: 'Answer first.' });
  useUi.getState().setRemoteControlModalPtyId('t1');
  rc.remoteControlDialog.acquire('t1')();
  await vi.advanceTimersByTimeAsync(0);
  expect(useUi.getState().remoteControlModalPtyId).toBeNull();
  expect(failure).toHaveBeenCalledWith(
    "Remote control wasn't turned on",
    expect.objectContaining({ message: 'Answer first.' }),
  );
});

describe('remoteControlQr', () => {
  it("each link gets its own code, never another link's", async () => {
    vi.useRealTimers();
    const one = await rc.remoteControlQr.ensure('https://claude.ai/rc/one');
    const two = await rc.remoteControlQr.ensure('https://claude.ai/rc/two');
    expect(one).toMatch(/^data:image\/png;base64,/);
    expect(two).not.toBe(one);
    expect(rc.remoteControlQr.get('https://claude.ai/rc/one').data).toBe(one);
  });
});

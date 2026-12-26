import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withChannels } from '@renderer/platform/__tests__/helpers/electronApiMock';
import '../store';

/* The control API's info (fetched once, shared) and the outside-access prompt. */

const s = vi.hoisted(() => ({ setOrchestratorAccess: vi.fn() }));
vi.mock('@renderer/state/settings', () => ({
  useSettings: { getState: () => ({ setOrchestratorAccess: s.setOrchestratorAccess }) },
}));

type Store = typeof import('../store');
type Platform = typeof import('@renderer/platform');
let store: Store;
let platform: Platform;

const info = { supported: true, launcherPath: '/bin/dashctl' };
let api: Record<
  'app:getControlInfo' | 'app:orchestratorAccessAnswer' | 'on',
  ReturnType<typeof vi.fn>
>;
const stops: Array<() => void> = [];

beforeEach(async () => {
  vi.resetModules();
  s.setOrchestratorAccess.mockClear();
  api = withChannels({
    'app:getControlInfo': vi.fn(async () => ({ success: true, data: info })),
    'app:orchestratorAccessAnswer': vi.fn(),
    on: vi.fn(() => () => {}),
  });
  (globalThis as unknown as { window: unknown }).window = { electronAPI: api };
  platform = await import('@renderer/platform');
  store = await import('../store');
  stops.push(platform.runInit(store.controlModule.init));
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  delete (globalThis as unknown as { window?: unknown }).window;
});

const settle = () => new Promise((r) => setTimeout(r, 0));
const read = () => {
  stops.push(store.controlInfo.subscribe('info', () => {}));
  return () => store.controlInfo.get('info').data;
};

describe('control info', () => {
  it('is read as Dash starts, so the first dialog to show it has it', async () => {
    await settle();
    expect(store.controlInfo.get('info').data).toEqual(info);
  });

  it('fetches once for every reader', async () => {
    const a = read();
    const b = read();
    await settle();
    expect(a()).toEqual(info);
    expect(b()).toEqual(info);
    expect(api['app:getControlInfo']).toHaveBeenCalledTimes(1);
  });

  it('a refused load reads as nothing and is tried again by the next reader', async () => {
    api['app:getControlInfo'].mockResolvedValueOnce({ success: false, error: 'x' });
    store.controlInfo.clear();
    stops.push(store.controlInfo.subscribe('info', () => {}));
    await settle();
    expect(store.controlInfo.get('info').data).toBeUndefined();
    stops.splice(0).forEach((stop) => stop());
    const again = read();
    await settle();
    expect(again()).toEqual(info);
  });

  it('a thrown load is tried again by the next reader', async () => {
    api['app:getControlInfo'].mockRejectedValueOnce(new Error('x'));
    store.controlInfo.clear();
    stops.push(store.controlInfo.subscribe('info', () => {}));
    await settle();
    stops.splice(0).forEach((stop) => stop());
    const again = read();
    await settle();
    expect(again()).toEqual(info);
  });
});

describe('the outside-access prompt', () => {
  const request = () => store.useAccessRequest.getState().requestId;

  it('opens on a request and closes when main ends that one, not another', () => {
    platform.bus.emit('app:orchestratorAccessRequest', { id: 'r1' });
    expect(request()).toBe('r1');
    platform.bus.emit('app:orchestratorAccessRequestEnded', { id: 'r0' });
    expect(request()).toBe('r1');
    platform.bus.emit('app:orchestratorAccessRequestEnded', { id: 'r1' });
    expect(request()).toBeNull();
  });

  it('Allow turns access on and answers; Deny only answers; the prompt stays until it ends', () => {
    platform.bus.emit('app:orchestratorAccessRequest', { id: 'r1' });
    store.answerAccessRequest('r1', true);
    expect(s.setOrchestratorAccess).toHaveBeenCalledWith(true);
    expect(api['app:orchestratorAccessAnswer']).toHaveBeenLastCalledWith({
      id: 'r1',
      allowed: true,
    });
    expect(request()).toBe('r1');
    store.endAccessRequest('r1');
    expect(request()).toBeNull();

    platform.bus.emit('app:orchestratorAccessRequest', { id: 'r2' });
    store.answerAccessRequest('r2', false);
    expect(s.setOrchestratorAccess).toHaveBeenCalledTimes(1);
    expect(api['app:orchestratorAccessAnswer']).toHaveBeenLastCalledWith({
      id: 'r2',
      allowed: false,
    });
  });

  it('a newer request denies the open one unless it was answered', () => {
    platform.bus.emit('app:orchestratorAccessRequest', { id: 'r1' });
    platform.bus.emit('app:orchestratorAccessRequest', { id: 'r2' });
    expect(api['app:orchestratorAccessAnswer']).toHaveBeenCalledWith({ id: 'r1', allowed: false });
    expect(request()).toBe('r2');

    store.answerAccessRequest('r2', true);
    platform.bus.emit('app:orchestratorAccessRequest', { id: 'r3' });
    expect(api['app:orchestratorAccessAnswer'].mock.calls).toEqual([
      [{ id: 'r1', allowed: false }],
      [{ id: 'r2', allowed: true }],
    ]);
    expect(request()).toBe('r3');
    // The newer one starts unanswered.
    store.answerAccessRequest('r3', false);
    expect(api['app:orchestratorAccessAnswer']).toHaveBeenLastCalledWith({
      id: 'r3',
      allowed: false,
    });
  });

  it('an answer to a request that is not open sends nothing', () => {
    store.answerAccessRequest('r1', true);
    platform.bus.emit('app:orchestratorAccessRequest', { id: 'r2' });
    store.answerAccessRequest('r1', true);
    expect(api['app:orchestratorAccessAnswer']).not.toHaveBeenCalled();
  });
});

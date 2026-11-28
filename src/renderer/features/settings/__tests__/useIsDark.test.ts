import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  return { useSettings: harnessedStore(createStore(() => ({ theme: 'system' as string }))) };
});
vi.mock('@renderer/state/settings/settingsStore', () => ({ useSettings: s.useSettings }));

const { useIsDark } = await import('../useIsDark');

/** A matchMedia whose answer the test flips, firing `change`. */
function media(initial: boolean) {
  const mq = Object.assign(new EventTarget(), { matches: initial });
  return {
    mq,
    set(v: boolean) {
      mq.matches = v;
      mq.dispatchEvent(new Event('change'));
    },
  };
}

let os: ReturnType<typeof media>;
beforeEach(() => {
  os = media(false);
  (globalThis as unknown as { window: unknown }).window = { matchMedia: () => os.mq };
  s.useSettings.setState({ theme: 'system' });
});
afterEach(() => {
  unmountAll();
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe('useIsDark', () => {
  it('under System follows the OS, live', () => {
    const h = renderHook(() => useIsDark());
    expect(h.result).toBe(false);
    os.set(true);
    expect(h.result).toBe(true);
  });

  it('an explicit theme wins over the OS', () => {
    s.useSettings.setState({ theme: 'light' });
    os.set(true);
    const h = renderHook(() => useIsDark());
    expect(h.result).toBe(false);
    s.useSettings.setState({ theme: 'dark' });
    expect(h.result).toBe(true);
  });

  it('unmount stops listening to the OS', () => {
    const h = renderHook(() => useIsDark());
    h.unmount();
    os.set(true);
    expect(h.result).toBe(false);
  });
});

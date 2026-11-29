import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import type { BlameRulerMark } from '../binding/extensions/blame';

// The harness's hooks over the rest of React, which the ui barrel's
// components call as they load.
vi.mock('react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('react');
  const { fakeReact } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  return {
    ...actual,
    ...fakeReact,
    default: { ...(actual.default as object), ...fakeReact.default },
  };
});

const { useCardClamp } = await import('./useCardClamp');

/*
 * The blame card's clamp: its ref is a new one (React attaches it again,
 * which measures again) whenever what the clamp reads changes.
 */

class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const mark = { top: 300, height: 20, lineStart: 1, lineEnd: 1 } as BlameRulerMark;
const area = (clientHeight: number) => ({ clientHeight }) as HTMLDivElement;
const card = () => ({ offsetWidth: 200, offsetHeight: 100, style: { top: '' } });

beforeEach(() => vi.stubGlobal('ResizeObserver', NoResizeObserver));
afterEach(() => {
  unmountAll();
  vi.unstubAllGlobals();
});

describe('useCardClamp', () => {
  it('a new area clamps the card again, inside the new area', () => {
    type Props = { area: HTMLDivElement | null };
    const hook = renderHook((p: Props) => useCardClamp(mark, p.area), { area: null } as Props);
    const before = hook.result;
    hook.rerender({ area: area(250) });
    expect(hook.result).not.toBe(before);
    const el = card();
    hook.result(el as unknown as HTMLDivElement);
    expect(el.style.top).toBe('146px');
  });

  it('the same mark and area keep the ref', () => {
    const shown = area(600);
    const hook = renderHook(() => useCardClamp(mark, shown));
    const before = hook.result;
    hook.rerender();
    expect(hook.result).toBe(before);
  });
});

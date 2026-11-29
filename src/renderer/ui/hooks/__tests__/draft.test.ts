import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const { useDraft } = await import('../useDraft');

afterEach(() => unmountAll());

describe('useDraft', () => {
  it('keeps an edit while the saved value is unchanged', () => {
    const h = renderHook((p: { saved: string }) => useDraft(p.saved), { saved: 'a' });
    h.result[1]('edited');
    h.rerender({ saved: 'a' });
    expect(h.result[0]).toBe('edited');
  });

  it('a new saved value replaces the draft in the same render', () => {
    let renders = 0;
    const h = renderHook(
      (p: { saved: string }) => {
        renders++;
        return useDraft(p.saved);
      },
      { saved: 'a' },
    );
    h.result[1]('edited');
    renders = 0;
    h.rerender({ saved: 'b' });
    expect(h.result[0]).toBe('b');
    // The render that saw the new value already returned it; the adjust adds one pass.
    expect(renders).toBeLessThanOrEqual(2);
  });

  it('applies toDraft to the saved value', () => {
    const h = renderHook((p: { saved: number }) => useDraft(p.saved, String), { saved: 6 });
    expect(h.result[0]).toBe('6');
    h.rerender({ saved: 0.5 });
    expect(h.result[0]).toBe('0.5');
  });

  it('an equal value in a new object keeps the draft', () => {
    const h = renderHook((p: { saved: { dirs: string[] } }) => useDraft(p.saved), {
      saved: { dirs: ['/a'] },
    });
    h.result[1]({ dirs: ['/a', '/b'] });
    h.rerender({ saved: { dirs: ['/a'] } });
    expect(h.result[0]).toEqual({ dirs: ['/a', '/b'] });
  });

  it('a literal argument does not loop', () => {
    const h = renderHook(() => useDraft({ env: { A: '1' } }));
    h.result[1]({ env: { A: '2' } });
    h.rerender();
    expect(h.result[0]).toEqual({ env: { A: '2' } });
  });
});

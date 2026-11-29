import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KeyboardEvent } from 'react';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const { nextSuggestion, useSuggestionField } = await import('../useSuggestionField');

afterEach(() => unmountAll());

/** `#name` before the caret, over a fixed list. */
const HASH = {
  at: (text: string, caret: number) => {
    const m = /#(\w*)$/u.exec(text.slice(0, caret));
    return m ? { start: caret - m[0].length, query: m[1]! } : null;
  },
  filter: (items: readonly string[], query: string) => items.filter((i) => i.startsWith(query)),
  value: (item: string) => item,
  insert: (text: string, at: { start: number }, _caret: number, value: string) => ({
    text: `${text.slice(0, at.start)}#${value} `,
    caret: at.start + value.length + 2,
  }),
};

const press = (key: string) => {
  const preventDefault = vi.fn();
  const e = { key, metaKey: false, ctrlKey: false, altKey: false, preventDefault };
  return { e: e as unknown as KeyboardEvent<HTMLTextAreaElement>, preventDefault };
};

/** The field with `text` typed and the caret at its end; `retype` replaces it. */
function typed(text: string) {
  const el = { value: text, selectionStart: text.length } as HTMLTextAreaElement;
  const setText = vi.fn();
  const h = renderHook(
    (p: { text: string }) =>
      useSuggestionField({
        field: { current: el },
        text: p.text,
        setText,
        trigger: HASH,
        source: ['alpha', 'alps', 'beta'],
      }),
    { text },
  );
  h.result.onSelect();
  const retype = (next: string) => {
    Object.assign(el, { value: next, selectionStart: next.length });
    h.rerender({ text: next });
    h.result.onSelect();
  };
  return { h, setText, retype };
}

describe('useSuggestionField', () => {
  it('Esc closes and keeps the text', () => {
    const { h, setText } = typed('see #al');
    expect(h.result.open).toBe(true);
    expect(h.result.items).toEqual(['alpha', 'alps']);
    const esc = press('Escape');
    expect(h.result.onKeyDown(esc.e)).toBe(true);
    expect(esc.preventDefault).toHaveBeenCalled();
    expect(h.result.open).toBe(false);
    expect(setText).not.toHaveBeenCalled();
    // Closed, the field has its keys back.
    expect(h.result.onKeyDown(press('Escape').e)).toBe(false);
  });

  it('the highlight stays in the list as it narrows', () => {
    const { h, retype } = typed('#');
    h.result.onKeyDown(press('ArrowDown').e);
    h.result.onKeyDown(press('ArrowDown').e);
    expect(h.result.active).toBe(2);
    retype('#al');
    expect(h.result.items).toEqual(['alpha', 'alps']);
    expect(h.result.active).toBe(1);
  });

  it('a new query starts at the top, where the last one sat', () => {
    const { h, retype } = typed('#');
    h.result.onKeyDown(press('ArrowDown').e);
    expect(h.result.active).toBe(1);
    retype('');
    retype('#');
    expect(h.result.active).toBe(0);
  });
});

describe('nextSuggestion', () => {
  it('moves and wraps round', () => {
    expect(nextSuggestion(0, 1, 3)).toBe(1);
    expect(nextSuggestion(2, 1, 3)).toBe(0);
    expect(nextSuggestion(0, -1, 3)).toBe(2);
    expect(nextSuggestion(0, 1, 0)).toBe(0);
  });
});

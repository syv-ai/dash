import { describe, expect, it } from 'vitest';
import {
  FRESH_SUGGESTIONS,
  close,
  nextSuggestion,
  pointTo,
  suggestionKey,
  suggestionState,
} from '../useSuggestionField';

const key = (name: string, mod: Partial<{ metaKey: boolean; shiftKey: boolean }> = {}) => ({
  key: name,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...mod,
});
const at = (start: number) => ({ start, query: '' });

describe('suggestionState', () => {
  it('a query with matches opens at the top', () => {
    expect(suggestionState({ query: at(4), count: 3, memory: FRESH_SUGGESTIONS })).toMatchObject({
      open: true,
      active: 0,
    });
  });

  it('highlights no row where the top one doesn’t lead, until the person moves to one', () => {
    const list = { query: at(4), count: 3, leads: false };
    expect(suggestionState({ ...list, memory: FRESH_SUGGESTIONS })).toMatchObject({
      open: true,
      active: -1,
    });
    const memory = pointTo(FRESH_SUGGESTIONS, at(4), 1);
    expect(suggestionState({ ...list, memory }).active).toBe(1);
  });

  it('no matches, no list', () => {
    expect(suggestionState({ query: at(4), count: 0, memory: FRESH_SUGGESTIONS }).open).toBe(false);
  });

  it('the highlight stays in the list as it narrows', () => {
    const memory = pointTo(FRESH_SUGGESTIONS, at(0), 2);
    expect(suggestionState({ query: at(0), count: 3, memory }).active).toBe(2);
    expect(suggestionState({ query: at(0), count: 2, memory }).active).toBe(1);
  });

  it('a highlight from another query is not this one’s', () => {
    const memory = pointTo(FRESH_SUGGESTIONS, at(0), 2);
    expect(suggestionState({ query: at(7), count: 3, memory }).active).toBe(0);
    const typedOn = { start: 0, query: 'm' };
    expect(suggestionState({ query: typedOn, count: 3, memory }).active).toBe(0);
  });

  it('once no query is typed, the next starts at the top, where the last one sat', () => {
    const moved = pointTo(FRESH_SUGGESTIONS, at(0), 1);
    const { memory } = suggestionState({ query: null, count: 0, memory: moved });
    expect(memory).toBe(FRESH_SUGGESTIONS);
    expect(suggestionState({ query: at(0), count: 3, memory }).active).toBe(0);
  });

  it('a closed list stays shut for its trigger, and opens again once the caret has left it', () => {
    const closed = close(FRESH_SUGGESTIONS, at(3));
    expect(suggestionState({ query: at(3), count: 2, memory: closed }).open).toBe(false);
    // Another trigger is its own.
    expect(suggestionState({ query: at(9), count: 2, memory: closed }).open).toBe(true);
    const { memory } = suggestionState({ query: null, count: 0, memory: closed });
    expect(suggestionState({ query: at(3), count: 2, memory }).open).toBe(true);
  });

  it('a list closed on one trigger opens again once the caret has moved to another and back', () => {
    const closed = close(FRESH_SUGGESTIONS, at(3));
    const elsewhere = suggestionState({ query: at(9), count: 2, memory: closed });
    expect(elsewhere.open).toBe(true);
    expect(suggestionState({ query: at(3), count: 2, memory: elsewhere.memory }).open).toBe(true);
  });

  it('keeps what it remembers while a query is typed', () => {
    const memory = close(FRESH_SUGGESTIONS, at(3));
    expect(suggestionState({ query: at(3), count: 2, memory }).memory).toBe(memory);
  });
});

describe('suggestionKey', () => {
  const open = { open: true, active: 1, count: 3 };

  it('Esc closes the list, and edits nothing', () => {
    expect(suggestionKey(key('Escape'), open)).toBe('close');
  });

  it('arrows move, wrapping round', () => {
    expect(suggestionKey(key('ArrowDown'), open)).toEqual({ move: 2 });
    expect(suggestionKey(key('ArrowUp'), { ...open, active: 0 })).toEqual({ move: 2 });
  });

  it('Enter and Tab pick the highlighted row', () => {
    expect(suggestionKey(key('Enter'), open)).toEqual({ pick: 1 });
    expect(suggestionKey(key('Tab'), open)).toEqual({ pick: 1 });
  });

  it('with no row highlighted Enter is the field’s, and Tab takes the first', () => {
    expect(suggestionKey(key('Enter'), { ...open, active: -1 })).toBeNull();
    expect(suggestionKey(key('Tab'), { ...open, active: -1 })).toEqual({ pick: 0 });
  });

  it('closed, or with a modifier, the key is the field’s', () => {
    expect(suggestionKey(key('Escape'), { ...open, open: false })).toBeNull();
    expect(suggestionKey(key('Enter', { metaKey: true }), open)).toBeNull();
    expect(suggestionKey(key('Tab', { shiftKey: true }), open)).toBeNull();
    expect(suggestionKey(key('a'), open)).toBeNull();
  });
});

describe('nextSuggestion', () => {
  it('moves and wraps round', () => {
    expect(nextSuggestion(0, 1, 3)).toBe(1);
    expect(nextSuggestion(2, 1, 3)).toBe(0);
    expect(nextSuggestion(0, -1, 3)).toBe(2);
    expect(nextSuggestion(0, 1, 0)).toBe(0);
  });

  it('from no row goes to the first, or up to the last', () => {
    expect(nextSuggestion(-1, 1, 3)).toBe(0);
    expect(nextSuggestion(-1, -1, 3)).toBe(2);
  });
});

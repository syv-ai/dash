import { describe, it, expect } from 'vitest';
import { nextSuggestion } from '../SuggestionMenu';

describe('nextSuggestion', () => {
  it('moves and wraps round', () => {
    expect(nextSuggestion(0, 1, 3)).toBe(1);
    expect(nextSuggestion(2, 1, 3)).toBe(0);
    expect(nextSuggestion(0, -1, 3)).toBe(2);
    expect(nextSuggestion(0, 1, 0)).toBe(0);
  });
});

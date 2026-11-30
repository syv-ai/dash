import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { SuggestionMenu } from '../suggestion-menu';
import { find } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what the field says about its list. The list itself is in a
// portal Node can't render; that its options carry the ids the field names
// is checked over CDP (scripts/smoke/suggestions.mjs).
const render = (open: boolean) =>
  createElement(SuggestionMenu, {
    open,
    items: [
      { value: 'ana', label: 'ana' },
      { value: 'bo', label: 'bo' },
    ],
    active: 1,
    onPick: () => {},
    onActiveChange: () => {},
    onClose: () => {},
    children: createElement('textarea', { 'aria-label': 'Reply' }),
  });
const field = (open: boolean) => find(render(open), (t) => t.name === 'textarea').attrs;

describe('SuggestionMenu', () => {
  it('tells its field a list of suggestions comes, and keeps the textarea a textbox', () => {
    expect(field(false)).toMatchObject({ 'aria-autocomplete': 'list', 'aria-haspopup': 'listbox' });
    expect(field(false)).not.toHaveProperty('role');
  });

  it('while shown, the field controls the list and its active descendant is the highlighted row', () => {
    const open = field(true);
    expect(open['aria-activedescendant']).toBe(`${open['aria-controls']}-1`);
    expect(field(false)).not.toHaveProperty('aria-controls');
    expect(field(false)).not.toHaveProperty('aria-activedescendant');
  });
});

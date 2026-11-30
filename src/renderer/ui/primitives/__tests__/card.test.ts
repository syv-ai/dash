import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { Card } from '../card';
import { Button } from '../button';
import { find, root } from '@renderer/ui/__tests__/helpers/markup';

describe('Card', () => {
  it('takes no press of its own: an interactive one hosts a stretched Button', () => {
    // @ts-expect-error a press on an article reaches no keyboard
    createElement(Card, { onClick: () => {} });
    const card = createElement(
      Card,
      { interactive: true },
      createElement(Button, { variant: 'bare', stretched: true }, 'Open'),
    );
    expect(root(card)).toMatchObject({ name: 'article' });
    expect(root(card).classes).toContain('stretch-host');
    expect(find(card, (t) => t.name === 'button').attrs).toHaveProperty('data-stretched');
  });
});

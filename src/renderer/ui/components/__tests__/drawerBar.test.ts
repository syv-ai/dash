import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { tags } from '../../__tests__/helpers/markup';
import { DrawerBar } from '../DrawerBar';

const classes = (live: boolean) =>
  tags(createElement(DrawerBar, { label: 'Terminal', live, onExpand: () => {} })).flatMap((t) => [
    ...t.classes,
  ]);

describe('DrawerBar', () => {
  it('shows a running service with the live green dot', () => {
    expect(classes(true)).toContain('bg-state-idle');
  });

  it('shows no dot when nothing runs', () => {
    expect(classes(false)).not.toContain('bg-state-idle');
  });
});

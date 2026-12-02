import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { tags } from '../../__tests__/helpers/markup';
import { DrawerBar } from '../DrawerBar';

const bar = (signal: 'live' | 'unseen') =>
  tags(createElement(DrawerBar, { label: 'Terminal', signal, onExpand: () => {} }));
const all = (signal: 'live' | 'unseen') => bar(signal).flatMap((t) => [...t.classes]);

describe('DrawerBar', () => {
  it('shows something not yet opened with the unseen dot alone, no warn tint', () => {
    expect(all('unseen')).toContain('bg-state-unseen');
    expect(all('unseen').some((c) => c.includes('warn') || c.includes('state-fail'))).toBe(false);
  });

  it('shows a running service with the live green dot', () => {
    expect(all('live')).toContain('bg-state-done');
  });
});

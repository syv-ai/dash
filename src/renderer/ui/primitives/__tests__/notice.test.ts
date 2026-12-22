import * as React from 'react';
import { describe, expect, it } from 'vitest';
import { root, tags, wrapping } from '@renderer/ui/__tests__/helpers/markup';
import { Notice } from '../alert';

describe('Notice', () => {
  it('fail sits on the neutral surface, with a red CircleAlert as its only colour', () => {
    const all = tags(
      React.createElement(Notice, { tone: 'fail', children: 'Could not list branches' }),
    );
    expect(all[0]?.classes).toContain('bg-well');
    expect([...(all[0]?.classes ?? [])].some((c) => c.includes('state-fail'))).toBe(false);
    expect(all.find((t) => t.classes.has('text-state-fail'))).toBeDefined();
    expect(all.find((t) => t.name === 'svg')?.attrs.class).toContain('lucide-circle-alert');
  });

  it('keeps the line breaks of what it says', () => {
    const notice = React.createElement(Notice, { children: 'error: one\nfatal: two' });
    expect(wrapping(notice, 'error: one\nfatal: two').classes).toContain('whitespace-pre-line');
  });

  it('neutral shows no mark unless given one', () => {
    const notice = React.createElement(Notice, { children: 'As last listed' });
    expect(tags(notice).some((t) => t.name === 'svg')).toBe(false);
    expect(root(notice).classes).toContain('bg-well');
  });
});

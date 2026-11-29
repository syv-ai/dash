import { createElement } from 'react';
import type * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { find } from '@renderer/ui/__tests__/helpers/markup';
import { IconButton, inertHandlers } from '../IconButton';

const event = (key?: string) => ({
  key: key ?? '',
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
});

describe('a disabled IconButton', () => {
  it('swallows a click and stops it at the button', () => {
    const e = event();
    inertHandlers.onClick(e);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(e.stopPropagation).toHaveBeenCalledOnce();
  });

  it.each(['Enter', ' '])('swallows %j, the key that would click it', (key) => {
    const e = event(key);
    inertHandlers.onKeyDown(e);
    expect(e.preventDefault).toHaveBeenCalledOnce();
    expect(e.stopPropagation).toHaveBeenCalledOnce();
  });

  it('lets other keys through (Tab moves on)', () => {
    const e = event('Tab');
    inertHandlers.onKeyDown(e);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(e.stopPropagation).not.toHaveBeenCalled();
  });
});

describe('IconButton', () => {
  // Its markup only: no DOM here, so that a row around it never hears a
  // disabled one's click or Enter, and does hear an enabled one's, is checked
  // over CDP on the gallery's row fixture (scripts/smoke/buttons.mjs).
  const button = (props: Partial<React.ComponentProps<typeof IconButton>>) =>
    find(
      createElement(IconButton, { title: 'Delete', children: 'x', ...props }),
      (t) => t.name === 'button',
    );

  it('a disabled one is aria-disabled, never disabled, so its tooltip can still show why', () => {
    const disabled = button({ disabled: true });
    expect(disabled.attrs).toMatchObject({ 'aria-disabled': 'true', 'aria-label': 'Delete' });
    expect(disabled.attrs).not.toHaveProperty('disabled');
  });

  it('an enabled one is neither', () => {
    const enabled = button({});
    expect(enabled.attrs).not.toHaveProperty('aria-disabled');
    expect(enabled.attrs).not.toHaveProperty('disabled');
  });
});

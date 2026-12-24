// @vitest-environment happy-dom
import { createElement, type ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Input } from '../input';
import { Textarea } from '../textarea';
import { Tooltip } from '../tooltip';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** What finds the control; named here, as `createElement` refuses a lone `data-` prop. */
const control = { role: 'textbox', 'data-testid': 'control' };

/** A control in its tooltip, with the focus as the keyboard or a script gives it. */
function focused(child: ReactElement): HTMLElement {
  render(createElement(Tooltip, { content: 'Search files', children: child }));
  const el = screen.getByTestId('control');
  act(() => el.focus());
  return el;
}

const tip = () => screen.queryByRole('tooltip');

describe('Tooltip on focus', () => {
  it("opens a button's", () => {
    focused(createElement('button', { ...control, role: 'button' }));
    expect(tip()?.textContent).toContain('Search files');
  });

  it.each([
    ['an input', createElement(Input, control)],
    ['a textarea', createElement(Textarea, control)],
  ])("leaves %s's shut, which still opens on hover", (_name, field) => {
    const el = focused(field);
    expect(el.matches(':focus-visible')).toBe(true);
    expect(tip()).toBeNull();
    fireEvent.pointerMove(el, { pointerType: 'mouse' });
    act(() => void vi.advanceTimersByTime(1000));
    expect(tip()?.textContent).toContain('Search files');
  });
});

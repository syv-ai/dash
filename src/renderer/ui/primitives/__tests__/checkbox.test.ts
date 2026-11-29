import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { Checkbox, CheckboxMark } from '../checkbox';
import { byRole, tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what the box says. That a click or Space toggles it, and a
// click does not reach the row, is checked over CDP.
const noop = () => {};
type Props = Parameters<typeof Checkbox>[0];
const render = (props: Partial<Props> = {}) =>
  createElement(Checkbox, { checked: false, onCheckedChange: noop, ...props });
const box = (props?: Partial<Props>) => byRole(render(props), 'checkbox');
/** The lucide icon inside, by name (`check`, `minus`), or none. */
const mark = (el: ReactElement) =>
  tags(el)
    .filter((t) => t.name === 'svg')
    .map((t) => [...t.classes].find((c) => c.startsWith('lucide-') && c !== 'lucide-icon'));

describe('Checkbox', () => {
  it('is a checkbox button that states its controlled value', () => {
    expect(box({ checked: true })).toMatchObject({
      name: 'button',
      attrs: { type: 'button', 'aria-checked': 'true' },
    });
    expect(box().attrs['aria-checked']).toBe('false');
  });

  it('ticked shows the tick; open shows nothing', () => {
    expect(mark(render({ checked: true }))).toEqual(['lucide-check']);
    expect(mark(render({ checked: false }))).toEqual([]);
  });

  it('mixed renders the dash and aria-checked="mixed"', () => {
    expect(box({ checked: 'mixed' }).attrs['aria-checked']).toBe('mixed');
    expect(mark(render({ checked: 'mixed' }))).toEqual(['lucide-minus']);
  });

  it('disabled is inert', () => {
    expect(box({ disabled: true }).attrs).toHaveProperty('disabled');
  });

  it('takes an accessible name', () => {
    expect(box({ 'aria-label': 'Mark viewed' }).attrs['aria-label']).toBe('Mark viewed');
  });
});

describe('CheckboxMark', () => {
  const render = (checked: boolean) => createElement(CheckboxMark, { checked });

  it('is a read-only checkbox, not a control', () => {
    const m = byRole(render(true), 'checkbox');
    expect(m.name).toBe('span');
    expect(m.attrs).toMatchObject({ 'aria-checked': 'true', 'aria-readonly': 'true' });
    expect(tags(render(true)).some((t) => t.name === 'button')).toBe(false);
  });

  it('done shows the tick, open nothing', () => {
    expect(mark(render(true))).toEqual(['lucide-check']);
    expect(byRole(render(false), 'checkbox').attrs['aria-checked']).toBe('false');
    expect(mark(render(false))).toEqual([]);
  });
});

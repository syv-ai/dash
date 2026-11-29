import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { Checkbox, CheckboxMark } from '../checkbox';
import { focusRing } from '../styles';
import { byRole, tags } from './helpers/markup';

// Static markup: what the box says and how it looks. That a click or Space
// toggles it, and a click does not reach the row, is checked over CDP.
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

  it('is the 14px round box; ticked is the neutral ink-3 fill (U1.5)', () => {
    expect([...box().classes]).toEqual(
      expect.arrayContaining(['size-3.5', 'rounded-full', 'border', 'border-ink-3/60']),
    );
    expect([...box({ checked: true }).classes]).toEqual(
      expect.arrayContaining(['border-ink-3', 'bg-ink-3', 'text-ground']),
    );
  });

  it('disabled is faded and inert', () => {
    const b = box({ disabled: true });
    expect(b.attrs).toHaveProperty('disabled');
    expect([...b.classes]).toEqual(
      expect.arrayContaining(['disabled:cursor-not-allowed', 'disabled:opacity-50']),
    );
  });

  it('takes an accessible name and the focus ring', () => {
    const b = box({ 'aria-label': 'Mark viewed' });
    expect(b.attrs['aria-label']).toBe('Mark viewed');
    expect([...b.classes]).toEqual(expect.arrayContaining(focusRing.split(' ')));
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

  it('done is the neutral ticked box, open the ring', () => {
    expect(mark(render(true))).toEqual(['lucide-check']);
    expect(byRole(render(true), 'checkbox').classes).toContain('bg-ink-3');
    expect(mark(render(false))).toEqual([]);
    expect(byRole(render(false), 'checkbox').classes).toContain('border-ink-3/60');
  });
});

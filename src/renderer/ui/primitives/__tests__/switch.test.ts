import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { Switch, type SwitchProps } from '../switch';
import { focusRing } from '../styles';
import { byRole, find } from './helpers/markup';

// Static markup: what the switch says and how it is styled. That a click or
// Space toggles it and a click does not reach the row is checked over CDP.
const noop = () => {};
const render = (props: Partial<SwitchProps> = {}) =>
  createElement(Switch, { checked: false, onCheckedChange: noop, ...props });
const track = (props?: Partial<SwitchProps>) => byRole(render(props), 'switch');
const thumb = (props?: Partial<SwitchProps>) =>
  find(render(props), (t) => t.name === 'span' && 'aria-hidden' in t.attrs);

describe('Switch', () => {
  it('is a switch button that states its controlled value', () => {
    expect(track({ checked: true })).toMatchObject({
      name: 'button',
      attrs: { type: 'button', 'aria-checked': 'true' },
    });
    expect(track({ checked: false }).attrs['aria-checked']).toBe('false');
  });

  it('passes its id and name through, for a label to bind', () => {
    expect(track({ id: 'pin', 'aria-label': 'Pin' }).attrs).toMatchObject({
      id: 'pin',
      'aria-label': 'Pin',
    });
  });

  it('comes in two sizes, md by default', () => {
    expect([...track().classes]).toEqual(expect.arrayContaining(['h-4.5', 'w-8']));
    expect([...track({ size: 'sm' }).classes]).toEqual(expect.arrayContaining(['h-4', 'w-7']));
    expect(thumb({ size: 'sm' }).classes).toContain('size-3');
  });

  it('on is an ink-3 track under a ground thumb; off a select tint under ink-2', () => {
    expect([...track().classes]).toEqual(
      expect.arrayContaining(['bg-select', 'aria-checked:bg-ink-3']),
    );
    expect([...thumb().classes]).toEqual(
      expect.arrayContaining([
        'bg-ink-2',
        'group-aria-checked/switch:bg-ground',
        'group-aria-checked/switch:translate-x-3.5',
      ]),
    );
  });

  it('disabled is faded and inert', () => {
    const t = track({ disabled: true });
    expect(t.attrs).toHaveProperty('disabled');
    expect(t.classes).toContain('disabled:opacity-40');
  });

  it('locked is inert and keeps its colours', () => {
    const t = track({ locked: true, checked: true });
    expect(t.attrs).toHaveProperty('disabled');
    expect(t.attrs['aria-checked']).toBe('true');
    expect(t.classes).not.toContain('disabled:opacity-40');
  });

  it("the thumb's transition is the calm token", () => {
    expect([...thumb().classes]).toEqual(
      expect.arrayContaining([
        'transition-[translate,background-color]',
        'duration-calm',
        'ease-settle',
      ]),
    );
    expect([...track().classes]).toEqual(
      expect.arrayContaining(['transition-colors', 'duration-calm']),
    );
  });

  it('shows the focus ring on keyboard focus', () => {
    expect([...track().classes]).toEqual(expect.arrayContaining(focusRing.split(' ')));
  });
});

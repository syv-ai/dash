import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { Switch, type SwitchProps } from '../switch';
import { byRole } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what the switch says. That a click or Space toggles it and a
// click does not reach the row is checked over CDP.
const noop = () => {};
const render = (props: Partial<SwitchProps> = {}) =>
  createElement(Switch, { checked: false, onCheckedChange: noop, ...props });
const track = (props?: Partial<SwitchProps>) => byRole(render(props), 'switch');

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

  it('disabled is inert', () => {
    expect(track({ disabled: true }).attrs).toHaveProperty('disabled');
  });

  it('locked is inert and still states its value', () => {
    const t = track({ locked: true, checked: true });
    expect(t.attrs).toHaveProperty('disabled');
    expect(t.attrs['aria-checked']).toBe('true');
  });
});

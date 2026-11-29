import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SwitchField } from '../SwitchField';
import { tags, type Tag } from '@renderer/ui/primitives/__tests__/helpers/markup';

// The label's click toggling the switch is the browser's (`for` names the
// switch); checked over CDP, with Space. Here: the binding and the cues.
type Props = Parameters<typeof SwitchField>[0];
const render = (props: Partial<Props> = {}) => {
  const all = tags(
    createElement(SwitchField, {
      label: 'Sounds',
      checked: true,
      onCheckedChange: () => {},
      ...props,
    }),
  );
  const one = (match: (t: Tag) => boolean) => {
    const found = all.find(match);
    if (!found) throw new Error('not rendered');
    return found;
  };
  return {
    all,
    name: one((t) => t.name === 'label'),
    control: one((t) => t.attrs.role === 'switch'),
  };
};

describe('SwitchField', () => {
  it('binds its name to the switch, so a click on the name toggles it', () => {
    const { name, control } = render();
    expect(control.attrs.id).toBeTruthy();
    expect(name.attrs.for).toBe(control.attrs.id);
    expect(name.classes).toContain('cursor-pointer');
  });

  it('puts the ⓘ outside the label, so it does not toggle', () => {
    const html = renderToStaticMarkup(
      createElement(SwitchField, {
        label: 'Sounds',
        hint: 'Plays a sound when a task finishes',
        checked: true,
        onCheckedChange: () => {},
      }),
    );
    // The label holds only its text; the ⓘ follows it.
    expect(html).toMatch(/<label[^>]*>Sounds<\/label>.*aria-label="More info"/);
  });

  it('disabled dims the name with the faded switch', () => {
    const { name, control } = render({ disabled: true });
    expect(name.classes).toContain('opacity-50');
    expect(control.attrs).toHaveProperty('disabled');
    expect(control.classes).toContain('disabled:opacity-40');
  });

  it('locked shows the lock, holds the switch at full colour and keeps the name', () => {
    const { all, name, control } = render({ locked: true });
    expect(all.some((t) => t.classes.has('lucide-lock'))).toBe(true);
    expect(control.attrs).toHaveProperty('disabled');
    expect(control.classes).not.toContain('disabled:opacity-40');
    expect(name.classes).not.toContain('opacity-50');
  });

  it('keeps its helper text in view', () => {
    const { all } = render({ helperText: 'Changing it restarts the session' });
    expect(all.some((t) => t.classes.has('type-caption'))).toBe(true);
  });
});

import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { CheckboxField } from '../CheckboxField';
import { find, root } from '@renderer/ui/primitives/__tests__/helpers/markup';

// The label's click reaching the box is the browser's (a <label> activates
// the button inside it); checked over CDP. Here: the box sits in the label.
type Props = Parameters<typeof CheckboxField>[0];
const render = (props: Partial<Props> = {}) => {
  const el = createElement(CheckboxField, {
    checked: true,
    onCheckedChange: () => {},
    label: 'Delete branch',
    ...props,
  });
  return {
    label: root(el),
    box: find(el, (t) => t.attrs.role === 'checkbox'),
    text: find(el, (t) => t.classes.has('text-ink-2')),
  };
};

describe('CheckboxField', () => {
  it('wraps the box and its text in one label, so the text toggles it', () => {
    const { label, box } = render();
    expect(label.name).toBe('label');
    expect(label.classes).toContain('cursor-pointer');
    expect(box.attrs['aria-checked']).toBe('true');
  });

  it('brightens its text on hover', () => {
    expect(render().text.classes).toContain('group-hover:text-ink');
  });

  it('disabled fades the row and the box is inert', () => {
    const { label, box, text } = render({ disabled: true });
    expect([...label.classes]).toEqual(
      expect.arrayContaining(['cursor-not-allowed', 'opacity-50']),
    );
    expect(box.attrs).toHaveProperty('disabled');
    expect(text.classes).not.toContain('group-hover:text-ink');
  });
});

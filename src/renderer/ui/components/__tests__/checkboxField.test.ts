import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { CheckboxField } from '../CheckboxField';
import { find, root } from '@renderer/ui/__tests__/helpers/markup';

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
  };
};

describe('CheckboxField', () => {
  it('wraps the box and its text in one label, so the text toggles it', () => {
    const { label, box } = render();
    expect(label.name).toBe('label');
    expect(box.attrs['aria-checked']).toBe('true');
  });

  it('disabled makes the box inert', () => {
    expect(render({ disabled: true }).box.attrs).toHaveProperty('disabled');
  });
});

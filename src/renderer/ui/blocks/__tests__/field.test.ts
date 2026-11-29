import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { Field, SettingRow } from '../Field';
import { root, tags } from '@renderer/ui/primitives/__tests__/helpers/markup';

const input = createElement('input', { 'aria-label': 'Name' });

describe('Field', () => {
  it('is a label around its control, so a click on the label focuses it', () => {
    const field = createElement(Field, { label: 'Name', children: input });
    expect(root(field).name).toBe('label');
    expect(tags(field).some((t) => t.name === 'input')).toBe(true);
  });

  it('is a plain div when it holds more than one control', () => {
    expect(root(createElement(Field, { label: 'Model', as: 'div', children: input })).name).toBe(
      'div',
    );
  });

  it('sets its name in the label type role, with the ⓘ beside it', () => {
    const all = tags(
      createElement(Field, { label: 'Name', hint: 'What it is called', children: input }),
    );
    expect(all.some((t) => t.classes.has('type-label'))).toBe(true);
    expect(all.some((t) => t.attrs.role === 'img' && t.attrs['aria-label'] === 'More info')).toBe(
      true,
    );
  });
});

describe('SettingRow', () => {
  it('binds its name to the control by htmlFor', () => {
    const name = tags(createElement(SettingRow, { label: 'Sounds', htmlFor: 'x' })).find((t) =>
      t.classes.has('type-body'),
    );
    expect(name).toMatchObject({ name: 'label', attrs: { for: 'x' } });
    expect(name?.classes).toContain('cursor-pointer');
  });

  it('is plain text when nothing is bound', () => {
    const name = tags(createElement(SettingRow, { label: 'Sounds' })).find((t) =>
      t.classes.has('type-body'),
    );
    expect(name?.name).toBe('span');
    expect(name?.classes).not.toContain('cursor-pointer');
  });
});

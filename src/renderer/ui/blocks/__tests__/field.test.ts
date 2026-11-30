import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Field, SettingRow } from '../Field';
import { root, tags } from '@renderer/ui/__tests__/helpers/markup';

const input = createElement('input');

describe('Field', () => {
  it('names its one control by htmlFor, so a click on the label focuses it', () => {
    const all = tags(createElement(Field, { label: 'Name', children: input }));
    const label = all.find((t) => t.name === 'label');
    const control = all.find((t) => t.name === 'input');
    expect(control?.attrs.id).toBeTruthy();
    expect(label?.attrs.for).toBe(control?.attrs.id);
  });

  it("keeps the ⓘ out of the label, so its name isn't the control's", () => {
    const html = renderToStaticMarkup(
      createElement(Field, { label: 'Name', hint: 'What it is called', children: input }),
    );
    expect(html).toMatch(/<label[^>]*>Name<\/label>/);
    expect(html).toMatch(/<button[^>]*aria-label="More info"/);
  });

  it('names a row of several controls as their group', () => {
    const field = createElement(Field, { label: 'Model', group: true, children: input });
    const name = tags(field).find((t) => t.classes.has('type-label'));
    expect(root(field)).toMatchObject({
      name: 'div',
      attrs: { role: 'group', 'aria-labelledby': name?.attrs.id },
    });
    expect(name?.name).toBe('span');
  });
});

describe('SettingRow', () => {
  it('binds its name to the control by htmlFor', () => {
    const name = tags(createElement(SettingRow, { label: 'Sounds', htmlFor: 'x' })).find((t) =>
      t.classes.has('type-body'),
    );
    expect(name).toMatchObject({ name: 'label', attrs: { for: 'x' } });
  });

  it('is plain text when nothing is bound', () => {
    const name = tags(createElement(SettingRow, { label: 'Sounds' })).find((t) =>
      t.classes.has('type-body'),
    );
    expect(name?.name).toBe('span');
  });
});

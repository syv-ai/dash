import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Field, SettingRow, type FieldControlProps } from '../Field';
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

  it('names a control that brings its own id by that id', () => {
    const all = tags(
      createElement(Field, { label: 'Name', children: createElement('input', { id: 'own' }) }),
    );
    expect(all.find((t) => t.name === 'label')?.attrs.for).toBe('own');
    expect(all.find((t) => t.name === 'input')?.attrs.id).toBe('own');
  });

  it('describes its control by its note, beside any description of its own', () => {
    const all = tags(
      createElement(Field, {
        label: 'URL',
        note: 'Starts with https://',
        children: createElement('input', { 'aria-describedby': 'mine' }),
      }),
    );
    const note = all.find((t) => t.classes.has('type-caption'));
    const described = all.find((t) => t.name === 'input')?.attrs['aria-describedby'];
    expect(described?.split(' ')).toEqual(['mine', note?.attrs.id]);
    expect(
      tags(createElement(Field, { label: 'URL', children: input })).find((t) => t.name === 'input')
        ?.attrs,
    ).not.toHaveProperty('aria-describedby');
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

  it("describes a group by its note, so the note is read as the group's", () => {
    const all = tags(
      createElement(Field, { label: 'Folders', group: true, note: 'Bad', children: input }),
    );
    const note = all.find((t) => t.classes.has('type-caption'));
    expect(note?.attrs.id).toBeTruthy();
    expect(all[0]?.attrs['aria-describedby']).toBe(note?.attrs.id);
  });

  it('lets the one control of a row take its name and note itself, the row then no group', () => {
    const all = tags(
      createElement(Field, {
        label: 'Add a link type',
        group: true,
        note: 'Refused',
        children: (control: FieldControlProps) => createElement('input', control),
      }),
    );
    const note = all.find((t) => t.classes.has('type-caption'));
    const name = all.find((t) => t.classes.has('type-label'));
    expect(note?.attrs.id).toBeTruthy();
    expect(all.find((t) => t.name === 'input')?.attrs).toMatchObject({
      'aria-labelledby': name?.attrs.id,
      'aria-describedby': note?.attrs.id,
    });
    expect(all[0]?.attrs).not.toHaveProperty('aria-describedby');
    expect(all[0]?.attrs).not.toHaveProperty('role');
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

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Shield } from 'lucide-react';
import { Select, SelectTrigger, optionAt, type SelectOption } from '../select';
import { Popover, PopoverTrigger } from '../popover';
import { find, root, type Tag } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what the closed select says. Opening it, the keys, the
// disabled row's ⓘ, the list's width and place, and Esc inside a dialog are
// checked over CDP (scripts/smoke/select.mjs).
type Model = 'opus' | 'sonnet' | 'haiku';
const OPTIONS: SelectOption<Model>[] = [
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku', disabled: true, disabledReason: 'Not on this plan' },
];
const noop = () => {};
const select = (props: Partial<Parameters<typeof Select<Model>>[0]> = {}) =>
  createElement(Select<Model>, {
    value: 'sonnet',
    onValueChange: noop,
    options: OPTIONS,
    'aria-label': 'Model',
    ...props,
  });

describe('Select', () => {
  it('is a closed button named by its aria-label', () => {
    expect(root(select())).toMatchObject({
      name: 'button',
      attrs: { type: 'button', 'aria-label': 'Model', 'aria-expanded': 'false' },
    });
  });

  it("renders the selected option's renderOption in the trigger", () => {
    const html = renderToStaticMarkup(
      select({ renderOption: (o) => createElement('em', null, `Model: ${o.label}`) }),
    );
    expect(html).toContain('<em>Model: Sonnet</em>');
    expect(html).not.toContain('Model: Opus');
  });

  it("shows the selected option's label by default, a disabled one too", () => {
    expect(renderToStaticMarkup(select({ value: 'haiku' }))).toContain('Haiku');
  });

  it('previews an option in its own font', () => {
    const fonts: SelectOption<string>[] = [{ value: 'menlo', label: 'Menlo', fontFamily: 'Menlo' }];
    const el = createElement(Select<string>, {
      value: 'menlo',
      onValueChange: noop,
      options: fonts,
    });
    const styled = (t: Tag) =>
      t.name === 'span' && /font-family:\s*Menlo/.test(t.attrs.style ?? '');
    expect(find(el, styled).name).toBe('span');
  });

  it("shows an option's icon before its label", () => {
    const el = createElement(Select<string>, {
      value: 'a',
      onValueChange: noop,
      options: [{ value: 'a', label: 'Careful', icon: Shield }],
    });
    const html = renderToStaticMarkup(el);
    expect(html.indexOf('lucide-shield')).toBeGreaterThan(-1);
    expect(html.indexOf('lucide-shield')).toBeLessThan(html.indexOf('Careful'));
  });

  it('shows the placeholder when the value is none of the options', () => {
    const html = renderToStaticMarkup(
      select({ value: 'gone' as Model, placeholder: 'Pick a model' }),
    );
    expect(html).toContain('Pick a model');
  });

  it('takes an empty string as an option value (the agent picker’s None)', () => {
    const el = createElement(Select<string>, {
      value: '',
      onValueChange: noop,
      options: [
        { value: '', label: 'None' },
        { value: 'reviewer', label: 'reviewer' },
      ],
    });
    expect(renderToStaticMarkup(el)).toContain('None');
  });

  it('lists nothing while closed', () => {
    const html = renderToStaticMarkup(select());
    expect(html).not.toContain('Opus');
    expect(html).not.toContain('Not on this plan');
  });
});

describe('optionAt', () => {
  it('names the option at the index Radix sends', () => {
    expect(optionAt(OPTIONS, '1')?.value).toBe('sonnet');
    expect(optionAt(OPTIONS, '0')?.value).toBe('opus');
  });

  it("names none for Radix's empty value (a form reset), not the first option", () => {
    expect(optionAt(OPTIONS, '')).toBeUndefined();
  });
});

describe('SelectTrigger', () => {
  const trigger = (disabled = false) =>
    createElement(
      Popover,
      null,
      createElement(
        PopoverTrigger,
        { asChild: true },
        createElement(SelectTrigger, { disabled }, createElement('span', null, 'main')),
      ),
    );

  it("alone is a popover's trigger: the popover's button, holding the caller's content", () => {
    const t = root(trigger());
    expect(t).toMatchObject({
      name: 'button',
      attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
    });
    expect(renderToStaticMarkup(trigger())).toContain('<span>main</span>');
  });

  it('passes disabled through', () => {
    expect(root(trigger(true)).attrs).toHaveProperty('disabled');
  });
});

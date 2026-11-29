import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Flame, Shield } from 'lucide-react';
import type { SelectOption } from '@renderer/ui/primitives';
import { OptionPicker } from '../OptionPicker';
import { tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: the closed picker. Its list, the ⓘ following the pick and a
// disabled option's ⓘ are checked over CDP (scripts/smoke/optionPicker.mjs).
type Mode = 'ask' | 'yolo';
const OPTIONS: SelectOption<Mode>[] = [
  { value: 'ask', label: 'Ask' },
  { value: 'yolo', label: 'Yolo', icon: Flame },
];
const picker = (props: Partial<Parameters<typeof OptionPicker<Mode>>[0]> = {}) =>
  createElement(OptionPicker<Mode>, {
    label: 'Permission mode',
    icon: Shield,
    value: 'ask',
    options: OPTIONS,
    hintFor: () => 'What it does',
    onChange: () => {},
    ...props,
  });

describe('OptionPicker', () => {
  it("the select is at the row's end", () => {
    const html = renderToStaticMarkup(picker());
    const name = html.indexOf('>Permission mode<');
    const select = html.indexOf('aria-label="Permission mode"');
    expect(name).toBeGreaterThanOrEqual(0);
    expect(html.slice(html.lastIndexOf('<', select), select)).toMatch(/^<button\b/);
    expect(select).toBeGreaterThan(name);
    expect(html.indexOf('<button', select)).toBe(-1);
  });

  it("shows the chosen option with its own icon, else the picker's", () => {
    // The trigger's first icon: the option's, before the select's chevron (the ⓘ is the row's).
    const icon = (value: Mode) => {
      const all = tags(picker({ value }));
      const trigger = all.findIndex((t) => t.attrs['aria-label'] === 'Permission mode');
      return all.slice(trigger).find((t) => t.name === 'svg');
    };
    expect(icon('ask')?.classes.has('lucide-shield')).toBe(true);
    expect(icon('yolo')?.classes.has('lucide-flame')).toBe(true);
  });

  it('puts the note under the row', () => {
    expect(renderToStaticMarkup(picker({ note: 'Restarts the session' }))).toContain(
      'Restarts the session',
    );
  });
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { fitDensity, Segmented, segmentAt, segmentTip, type SegmentOption } from '../Segmented';
import { firstFitting } from '@renderer/ui/hooks';
import { byRole, tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: what the row says on first render (full density). Clicks,
// keys, the disabled option's tip and the density at each width are checked
// over CDP (scripts/smoke/tabs.mjs).
type Filter = 'changed' | 'all' | 'stash';
const OPTIONS: SegmentOption<Filter>[] = [
  { value: 'changed', label: 'Changed', count: 4 },
  { value: 'all', label: 'All files' },
  { value: 'stash', label: 'Stash', disabled: true, title: 'Nothing stashed' },
];
const row = <T extends string | number | null>(
  value: T,
  options: SegmentOption<T>[],
  props: { fullWidth?: boolean; size?: 'sm' | 'md' } = {},
) =>
  createElement(Segmented<T>, {
    value,
    options,
    onChange: () => {},
    'aria-label': 'Filter',
    ...props,
  });
const radios = (el: React.ReactElement) => tags(el).filter((t) => t.attrs.role === 'radio');

describe('Segmented', () => {
  it('is a radiogroup named by its aria-label, one radio per option, the selected one checked', () => {
    const el = row<Filter>('all', OPTIONS);
    expect(byRole(el, 'radiogroup').attrs['aria-label']).toBe('Filter');
    // The measuring rows hold no radio.
    expect(radios(el).map((r) => [r.name, r.attrs['aria-checked']])).toEqual([
      ['button', 'false'],
      ['button', 'true'],
      ['button', 'false'],
    ]);
  });

  it('checks none while the value names no option', () => {
    const el = row<Filter>('gone' as Filter, OPTIONS);
    expect(radios(el).every((r) => r.attrs['aria-checked'] === 'false')).toBe(true);
  });

  it('a disabled option is aria-disabled, not disabled, so its tip can still show', () => {
    const stash = radios(row<Filter>('changed', OPTIONS))[2]!;
    expect(stash.attrs['aria-disabled']).toBe('true');
    expect(stash.attrs).not.toHaveProperty('disabled');
  });

  it('takes null and number values', () => {
    const el = row<number | null>(null, [
      { value: null, label: 'Any' },
      { value: 2, label: 'Two' },
    ]);
    expect(radios(el).map((r) => r.attrs['aria-checked'])).toEqual(['true', 'false']);
    const two = row<number | null>(2, [
      { value: null, label: 'Any' },
      { value: 2, label: 'Two' },
    ]);
    expect(radios(two).map((r) => r.attrs['aria-checked'])).toEqual(['false', 'true']);
  });

  it('shows the labels and, at full density, the counts', () => {
    const html = renderToStaticMarkup(row<Filter>('changed', OPTIONS, { size: 'sm' }));
    for (const text of ['Changed', 'All files', 'Stash', '>4<']) expect(html).toContain(text);
  });
});

describe('segmentAt', () => {
  it('names the option at the index Radix sends, whatever its own value', () => {
    const any: SegmentOption<number | null>[] = [
      { value: null, label: 'Any' },
      { value: 2, label: 'Two' },
    ];
    expect(segmentAt(any, '0')?.value).toBeNull();
    expect(segmentAt(any, '1')?.value).toBe(2);
  });

  it('names none for an option that is off, so it is never picked', () => {
    expect(segmentAt(OPTIONS, '2')).toBeUndefined();
    expect(segmentAt(OPTIONS, '0')?.value).toBe('changed');
  });
});

describe('fitDensity', () => {
  const needs = [300, 260, 230];

  it('keeps the counts while the full row fits', () => {
    expect(fitDensity(300, needs)).toBe('full');
    expect(fitDensity(400, needs)).toBe('full');
  });

  it('drops the counts, then tightens, then truncates', () => {
    expect(fitDensity(299, needs)).toBe('uncounted');
    expect(fitDensity(259, needs)).toBe('tight');
    expect(fitDensity(229, needs)).toBe('truncated');
  });

  it('allows half a pixel of rounding', () => {
    expect(fitDensity(299.6, needs)).toBe('full');
  });
});

describe('segmentTip', () => {
  it('is the title while the count shows', () => {
    expect(segmentTip({ label: 'Files', count: 7 }, true)).toBeUndefined();
    expect(segmentTip({ label: 'Files', count: 7, title: 'PR files' }, true)).toBe('PR files');
  });

  it('carries the count once the badge is gone', () => {
    expect(segmentTip({ label: 'Files', count: 7 }, false)).toBe('Files: 7');
    expect(segmentTip({ label: 'Files', count: 7, title: 'PR files' }, false)).toBe('PR files (7)');
    expect(segmentTip({ label: 'History' }, false)).toBeUndefined();
  });

  it('names what the count counts, badge shown or not, once told', () => {
    const opt = { label: 'Comments', count: 3, countLabel: 'Unresolved' };
    const card = { title: 'Comments', body: undefined, lines: [{ label: 'Unresolved', value: 3 }] };
    expect(segmentTip(opt, true)).toEqual(card);
    expect(segmentTip(opt, false)).toEqual(card);
    expect(segmentTip({ ...opt, count: undefined }, true)).toBeUndefined();
  });

  it('shows the chord that picks it beside its label', () => {
    const shortcut = ['⌘', '⇧', 'E'];
    expect(segmentTip({ label: 'Files', shortcut }, true)).toEqual({ title: 'Files', shortcut });
    expect(
      segmentTip({ label: 'Files', count: 3, countLabel: 'Changed files', shortcut }, false),
    ).toEqual({ title: 'Files', shortcut, lines: [{ label: 'Changed files', value: 3 }] });
  });
});

describe('firstFitting', () => {
  it('is null when no measured row fits (the folder tabs then keep their labels)', () => {
    expect(firstFitting(200, [334, 302], ['full', 'uncounted'])).toBeNull();
    expect(firstFitting(310, [334, 302], ['full', 'uncounted'])).toBe('uncounted');
  });
});

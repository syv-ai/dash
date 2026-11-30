import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { find, tags, type Tag } from '@renderer/ui/__tests__/helpers/markup';
import { clampPercent, Meter } from '../progress';

type Props = Parameters<typeof Meter>[0];
const meter = (props: Props) => createElement(Meter, props);
const render = (props: Props) => renderToStaticMarkup(meter(props));
const hasRole = (t: Tag) => 'role' in t.attrs;
/** The track: the element that carries the role. */
const track = (props: Props) => find(meter(props), hasRole);
/** The fill: the element inside the track. */
const fill = (props: Props) => {
  const all = tags(meter(props));
  return all[all.findIndex(hasRole) + 1]!;
};

describe('clampPercent', () => {
  it('keeps 0–100 and clamps outside it', () => {
    expect(clampPercent(42)).toBe(42);
    expect(clampPercent(-5)).toBe(0);
    expect(clampPercent(140)).toBe(100);
  });

  it('reads NaN as 0', () => {
    expect(clampPercent(Number.NaN)).toBe(0);
  });
});

describe('Meter', () => {
  it('role="meter" survives', () => {
    expect(track({ value: 40, 'aria-label': 'Usage' }).attrs.role).toBe('meter');
    const download = track({ value: 40, role: 'progressbar', 'aria-label': 'Downloading' });
    expect(download.attrs.role).toBe('progressbar');
  });

  it('reads 0–100 with the value rounded', () => {
    const { attrs } = track({ value: 41.6, 'aria-label': 'Usage' });
    expect(attrs['aria-valuenow']).toBe('42');
    expect(attrs['aria-valuemin']).toBe('0');
    expect(attrs['aria-valuemax']).toBe('100');
  });

  it('a NaN level reads 0', () => {
    const nan: Props = { value: Number.NaN, label: 'Usage' };
    expect(track(nan).attrs['aria-valuenow']).toBe('0');
    expect(fill(nan).attrs.style).toContain('width:0%');
    expect(render(nan)).toContain('>0%<');
  });

  it('a level outside 0–100 fills to the edge; inside, to the unrounded value', () => {
    expect(fill({ value: 140, 'aria-label': 'Usage' }).attrs.style).toContain('width:100%');
    expect(fill({ value: 41.6, 'aria-label': 'Usage' }).attrs.style).toContain('width:41.6%');
  });

  it('is named by its aria-label, else by a string label', () => {
    expect(track({ value: 1, label: 'Session' }).attrs['aria-label']).toBe('Session');
    const both = track({ value: 1, label: 'Session', 'aria-label': 'Context' });
    expect(both.attrs['aria-label']).toBe('Context');
  });

  it('with a label, a row shows it, the rounded percent and the detail', () => {
    const html = render({ value: 41.6, label: 'Usage', detail: 'resets 4h' });
    expect(html).toMatch(/>Usage<.*>42%<.*>resets 4h</);
  });

  it('without a label, only the track', () => {
    expect(render({ value: 10, 'aria-label': 'Usage' })).not.toContain('%<');
  });

  it('a tone colours the fill and the percent; neutral is ink-3', () => {
    const fail: Props = { value: 90, tone: 'fail', label: 'Usage' };
    expect(fill(fail).classes).toContain('bg-state-fail');
    expect(render(fail)).toContain('text-state-fail');
    expect(fill({ value: 9, 'aria-label': 'Usage' }).classes).toContain('bg-ink-3');
  });

  it('a colour overrides the tone through --meter-color', () => {
    const coloured: Props = { value: 90, tone: 'fail', color: 'hsl(1 2% 3%)', label: 'Usage' };
    expect(fill(coloured).classes).toContain('bg-(--meter-color)');
    expect(fill(coloured).attrs.style).toContain('--meter-color:hsl(1 2% 3%)');
    expect(render(coloured)).toContain('text-(--meter-color)');
    expect(render(coloured)).not.toContain('text-state-fail');
  });

  it('md is the 4px track, sm the 2px hairline, on the hover tint', () => {
    expect(track({ value: 1, 'aria-label': 'x' }).classes).toContain('h-1');
    expect(track({ value: 1, size: 'sm', 'aria-label': 'x' }).classes).toContain('h-0.5');
    expect(track({ value: 1, 'aria-label': 'x' }).classes).toContain('bg-hover');
  });

  it("the fill's width moves on the slow token and the settle curve", () => {
    const { classes } = fill({ value: 1, 'aria-label': 'x' });
    expect(classes).toContain('transition-[width]');
    expect(classes).toContain('duration-slow');
    expect(classes).toContain('ease-settle');
  });
});

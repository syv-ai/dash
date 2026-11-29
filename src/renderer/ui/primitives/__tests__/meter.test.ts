import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { clampPercent, Meter } from '../progress';

const render = (props: Parameters<typeof Meter>[0]) =>
  renderToStaticMarkup(createElement(Meter, props));
/** The track's opening tag: the element that carries the role. */
const track = (html: string) => /<div [^>]*role="[^"]*"[^>]*>/.exec(html)?.[0] ?? '';
/** The fill's attributes: the element inside the track. */
const fill = (html: string) => /role="[^"]*"[^>]*><div ([^>]*)>/.exec(html)?.[1] ?? '';
const attr = (tag: string, name: string) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1];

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
    expect(attr(track(render({ value: 40, 'aria-label': 'Usage' })), 'role')).toBe('meter');
    const download = render({ value: 40, role: 'progressbar', 'aria-label': 'Downloading' });
    expect(attr(track(download), 'role')).toBe('progressbar');
  });

  it('reads 0–100 with the value rounded', () => {
    const t = track(render({ value: 41.6, 'aria-label': 'Usage' }));
    expect(attr(t, 'aria-valuenow')).toBe('42');
    expect(attr(t, 'aria-valuemin')).toBe('0');
    expect(attr(t, 'aria-valuemax')).toBe('100');
  });

  it('a NaN level reads 0', () => {
    const html = render({ value: Number.NaN, label: 'Usage' });
    expect(attr(track(html), 'aria-valuenow')).toBe('0');
    expect(fill(html)).toContain('width:0%');
    expect(html).toContain('>0%<');
  });

  it('a level outside 0–100 fills to the edge; inside, to the unrounded value', () => {
    expect(fill(render({ value: 140, 'aria-label': 'Usage' }))).toContain('width:100%');
    expect(fill(render({ value: 41.6, 'aria-label': 'Usage' }))).toContain('width:41.6%');
  });

  it('is named by its aria-label, else by a string label', () => {
    expect(attr(track(render({ value: 1, label: 'Session' })), 'aria-label')).toBe('Session');
    const both = render({ value: 1, label: 'Session', 'aria-label': 'Context' });
    expect(attr(track(both), 'aria-label')).toBe('Context');
  });

  it('with a label, a row shows it, the rounded percent and the detail', () => {
    const html = render({ value: 41.6, label: 'Usage', detail: 'resets 4h' });
    expect(html).toMatch(/>Usage<.*>42%<.*>resets 4h</);
  });

  it('without a label, only the track', () => {
    expect(render({ value: 10, 'aria-label': 'Usage' })).not.toContain('%<');
  });

  it('a tone colours the fill and the percent; neutral is ink-3', () => {
    const html = render({ value: 90, tone: 'fail', label: 'Usage' });
    expect(fill(html)).toContain('bg-state-fail');
    expect(html).toContain('text-state-fail');
    expect(fill(render({ value: 9, 'aria-label': 'Usage' }))).toContain('bg-ink-3');
  });

  it('a colour overrides the tone through --meter-color', () => {
    const html = render({ value: 90, tone: 'fail', color: 'hsl(1 2% 3%)', label: 'Usage' });
    expect(fill(html)).toContain('bg-(--meter-color)');
    expect(fill(html)).toContain('--meter-color:hsl(1 2% 3%)');
    expect(html).toContain('text-(--meter-color)');
    expect(html).not.toContain('text-state-fail');
  });

  it('md is the 4px track, sm the 2px hairline, on the hover tint', () => {
    expect(track(render({ value: 1, 'aria-label': 'x' }))).toMatch(/ h-1[ "]/);
    expect(track(render({ value: 1, size: 'sm', 'aria-label': 'x' }))).toContain('h-0.5');
    expect(track(render({ value: 1, 'aria-label': 'x' }))).toContain('bg-hover');
  });

  it("the fill's width moves on the slow token and the settle curve", () => {
    const f = fill(render({ value: 1, 'aria-label': 'x' }));
    expect(f).toContain('transition-[width]');
    expect(f).toContain('duration-slow');
    expect(f).toContain('ease-settle');
  });
});

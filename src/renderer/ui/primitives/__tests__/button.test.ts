import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { Button, type ButtonProps } from '../button';
import { focusRing } from '../styles';
import { root } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: the classes a variant puts on the element, read by what
// they do (a fill, a padding, a radius), not as a pinned list.
const render = (props: ButtonProps) => root(createElement(Button, props, 'Go'));
const FILL = /^(bg-|shadow|border)/;
const PADDING = /^(p[xytrbl]?|h|size)-/;
const RADIUS = /^rounded/;
const matching = (classes: Set<string>, pattern: RegExp) =>
  [...classes].filter((c) => pattern.test(c));

describe('Button', () => {
  it('bare has the focus ring and no fill, padding or radius', () => {
    // A size is ignored: bare draws nothing of its own.
    const bare = render({ variant: 'bare', size: 'md' });
    expect(bare).toMatchObject({ name: 'button', attrs: { type: 'button' } });
    for (const c of focusRing.split(' ')) expect(bare.classes).toContain(c);
    for (const p of [FILL, PADDING, RADIUS]) expect(matching(bare.classes, p)).toEqual([]);
    // The patterns do find a drawn variant's fill, padding and radius.
    const drawn = render({ variant: 'secondary', size: 'md' });
    for (const p of [FILL, PADDING, RADIUS]) expect(matching(drawn.classes, p)).not.toEqual([]);
  });
});

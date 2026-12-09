import { createElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextLink } from '../text-link';
import { linkClass } from '../styles';
import { root, tags } from '@renderer/ui/__tests__/helpers/markup';

// Static markup: which element each form is; and what a link's click opens.
// That an action acts and stays off the row around it is checked over CDP.
type Props = Parameters<typeof TextLink>[0];
const render = (props: Omit<Props, 'children'>) =>
  createElement(TextLink, { ...props, children: 'Go' });

afterEach(() => vi.unstubAllGlobals());

/** Clicks a link to `href` (the element TextLink renders, its handler called as React would); what it opened. */
function click(href: string): unknown[][] {
  const opened: unknown[][] = [];
  vi.stubGlobal('window', { open: (...args: unknown[]) => void opened.push(args) });
  // The link is the child of its tooltip.
  const tip = TextLink({ href, children: 'Go' }) as ReactElement<{ children: ReactElement }>;
  const link = tip.props.children as ReactElement<{
    onClick(e: { preventDefault(): void; stopPropagation(): void }): void;
  }>;
  link.props.onClick({ preventDefault() {}, stopPropagation() {} });
  return opened;
}

describe('TextLink', () => {
  it('with an href is a real link', () => {
    expect(root(render({ href: 'https://syv.ai' }))).toMatchObject({
      name: 'a',
      attrs: { href: 'https://syv.ai', target: '_blank' },
    });
  });

  // Which of them leaves the app (to main's link opener, which decides) or goes nowhere.
  it.each(['mailto:a@b.dk', 'dash-smoke://g', 'HTTPS://syv.ai', 'vscode-insiders://file/a'])(
    'a click on %s, with a scheme, opens it in a new window',
    (href) => {
      expect(click(href)).toEqual([[href, '_blank', 'noopener']]);
    },
  );

  it.each(['#top', 'docs/a.md', '/abs/path', '1password:x'])(
    'a click on %s, without a scheme, opens nothing',
    (href) => {
      expect(click(href)).toEqual([]);
    },
  );

  it('without one is a button in the link look, never an <a>', () => {
    const action = render({ onClick: () => {} });
    expect(root(action)).toMatchObject({ name: 'button', attrs: { type: 'button' } });
    expect(tags(action).some((t) => t.name === 'a' || 'role' in t.attrs)).toBe(false);
    for (const c of linkClass.split(' ')) expect(root(action).classes).toContain(c);
  });

  it('an action wraps in its text, and ellipsizes only where asked (a truncating parent)', () => {
    expect(root(render({ onClick: () => {} })).classes).not.toContain('whitespace-nowrap');
    expect(root(render({ onClick: () => {}, truncate: true })).classes).toContain('text-ellipsis');
  });

  it("an ink site's action drops link blue, as its link does", () => {
    expect(root(render({ onClick: () => {}, inkAt: 'sync-text' })).classes).not.toContain(
      'text-link',
    );
    expect(root(render({ href: '#', inkAt: 'sync-text' })).classes).not.toContain('text-link');
  });
});

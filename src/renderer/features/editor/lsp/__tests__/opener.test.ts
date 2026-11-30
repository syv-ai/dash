import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLinkHandler } from '@renderer/platform';

/** The link opener Monaco would hold, as registered with the fake below. */
const registered = vi.hoisted(() => ({
  links: [] as Array<{ open(uri: { scheme: string; toString(): string }): boolean }>,
}));

vi.mock('../../monaco-workers', () => ({
  monaco: {
    editor: {
      registerEditorOpener: () => ({ dispose() {} }),
      registerLinkOpener: (opener: (typeof registered.links)[number]) => {
        registered.links.push(opener);
        return { dispose: () => registered.links.splice(registered.links.indexOf(opener), 1) };
      },
    },
  },
}));

const { registerOpeners } = await import('../opener');

/** A Monaco URI as the link detector hands it over. */
const uri = (href: string) => ({ scheme: href.slice(0, href.indexOf(':')), toString: () => href });

let release: (() => void) | null = null;
afterEach(() => release?.());

/** Clicks `href` in an editor; what Monaco's opener answered and what reached the link port. */
function click(href: string) {
  const opened: string[] = [];
  release = setLinkHandler(async (url) => void opened.push(url));
  const answers = registered.links.map((l) => l.open(uri(href)));
  return { handled: answers.some(Boolean), opened };
}

describe('the editor link opener', () => {
  const handle = registerOpeners();

  it.each(['https://syv.ai/x', 'mailto:a%40b.dk', 'slack://open', 'file:///p/a.ts#L3'])(
    'sends %s through Dash’s link port and keeps it from Monaco’s window.open',
    (href) => {
      expect(click(href)).toEqual({ handled: true, opened: [href] });
    },
  );

  it('leaves command: links to Monaco, which runs only editor commands', () => {
    expect(click('command:editor.action.foo')).toEqual({ handled: false, opened: [] });
  });

  it('is gone once released', () => {
    handle.dispose();
    expect(registered.links).toEqual([]);
  });
});

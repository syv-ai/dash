import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { URI } from 'monaco-editor/esm/vs/base/common/uri.js';
import type { Uri } from 'monaco-editor';
import { setLinkHandler } from '@renderer/platform';

type Opener = { open(target: string | Uri): Promise<boolean> };

/** Monaco's opener service, recording what registers with it (the real one needs a window). */
const service = vi.hoisted(() => ({
  openers: [] as Opener[],
  registerOpener(opener: Opener) {
    service.openers.unshift(opener);
    return { dispose() {} };
  },
}));
vi.mock('monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js', () => ({
  StandaloneServices: { get: () => service },
}));

const { installLinkOpener } = await import('../linkOpener');

const ADO = 'https://dev.azure.com/o/p/_git/r?path=/src/a.ts&version=GBmain';
const MAIL = 'mailto:a@b.dk?subject=Hi%20there';
const SLACK = 'slack://channel?team=T1&id=C2';
const FILE = 'file:///a.ts#L10,5';
const COMMAND = 'command:editor.action.foo';

let opened: string[] = [];
let release: () => void = () => {};
beforeEach(() => {
  opened = [];
  release = setLinkHandler(async (url) => void opened.push(url));
  installLinkOpener();
});
afterEach(() => release());

/** What Monaco's first opener answers for `target`, as the link detector or a hover hands it over. */
const open = (target: string | Uri) => service.openers[0]!.open(target);

describe('the editor link opener', () => {
  it.each([ADO, MAIL, SLACK, FILE, COMMAND])(
    'sends %s, as the editor found it, through Dash’s link port and ends there',
    async (href) => {
      expect(await open(href)).toBe(true);
      expect(opened).toEqual([href]);
    },
  );

  it.each([
    [ADO, 'path=/src/a.ts&version=GBmain'],
    [MAIL, 'subject=Hi%20there'],
    [SLACK, 'team=T1&id=C2'],
  ])('keeps the query of a parsed %s', async (href, query) => {
    await open(URI.parse(href));
    expect(opened).toHaveLength(1);
    expect(opened[0]).toContain(query);
  });

  it('keeps a parsed mailto address readable', async () => {
    await open(URI.parse(MAIL));
    expect(opened).toEqual([MAIL]);
  });

  it('is installed once however often it is asked', () => {
    installLinkOpener();
    expect(service.openers).toHaveLength(1);
  });
});

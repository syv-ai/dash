import type { BrowserWindow } from 'electron';
import { mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { pathToFileURL } from 'url';
import { describe, expect, it, vi } from 'vitest';
import { linkPlatform, type LinkOutcome } from '@shared/links';
import { createLinkOpener, type LinkOpenerDeps } from '../linkOpener';

const WIN = { id: 1 } as unknown as BrowserWindow;
const TWO_MINUTES = 2 * 60_000;

/** The opener over recording fakes: every OS call lands in `calls`, every handler lookup in `protocols`. */
function harness(over: Partial<LinkOpenerDeps> & { appNames?: Record<string, string> } = {}) {
  const { appNames = { 'slack://': 'Slack', 'foo://': 'Foo' }, ...deps } = over;
  const calls: [string, ...unknown[]][] = [];
  const protocols: string[] = [];
  let time = 1_000;
  const opener = createLinkOpener({
    openExternal: async (url) => void calls.push(['openExternal', url]),
    openPath: async (path) => (calls.push(['openPath', path]), ''),
    showItemInFolder: (path) => void calls.push(['showItemInFolder', path]),
    appNameForProtocol: (protocol) => (protocols.push(protocol), appNames[protocol] ?? ''),
    realpath: (path) => path,
    platform: 'darwin',
    localHost: 'mymac',
    taskRoot: (taskId) => (taskId === 't1' ? '/p' : undefined),
    forward: (win, url) => void calls.push(['forward', win, url]),
    now: () => time,
    ...deps,
  });
  return { opener, calls, protocols, advance: (ms: number) => void (time += ms) };
}

function ticketOf(outcome: LinkOutcome): string {
  if (outcome.status !== 'confirm') throw new Error(`expected a confirm, got ${outcome.status}`);
  return outcome.ticket;
}

const MALFORMED: LinkOutcome = { status: 'refused', reason: 'malformed' };

describe('open: web links', () => {
  it('opens the parsed href, never the raw string', async () => {
    const { opener, calls } = harness();
    await expect(opener.open({ url: '  HTTPS://Example.COM \n' })).resolves.toEqual({
      status: 'opened',
    });
    expect(calls).toEqual([['openExternal', 'https://example.com/']]);
  });

  it("answers the OS's refusal as unavailable, not as an exception", async () => {
    const { opener } = harness({
      openExternal: async () => {
        throw new Error('no browser');
      },
    });
    await expect(opener.open({ url: 'https://example.com' })).rejects.toMatchObject({
      message: 'no browser',
      code: 'UNAVAILABLE',
    });
  });
});

describe('open: app links', () => {
  it('shows the link it asks about whole, as it will open', async () => {
    const { opener, calls } = harness();
    const outcome = await opener.open({ url: `slack://x?q=${'é'.repeat(1000)}` });
    const href = `slack://x?q=${'%C3%A9'.repeat(1000)}`;
    expect(outcome).toMatchObject({ status: 'confirm', ask: { kind: 'app', url: href } });
    await opener.confirm({ ticket: ticketOf(outcome) });
    expect(calls).toEqual([['openExternal', href]]);
  });

  it('refuses a link that grows past the limit once encoded, opening nothing', async () => {
    const { opener, calls } = harness();
    await expect(opener.open({ url: `slack://x?q=${'é'.repeat(3000)}` })).resolves.toEqual(
      MALFORMED,
    );
    expect(calls).toEqual([]);
  });

  it('asks, naming the app, and opens nothing until the ticket is confirmed', async () => {
    const { opener, calls } = harness();
    const outcome = await opener.open({ url: 'SLACK://channel?team=T1' });
    expect(outcome).toEqual({
      status: 'confirm',
      ticket: expect.any(String),
      ask: { kind: 'app', scheme: 'slack', appName: 'Slack', url: 'slack://channel?team=T1' },
    });
    expect(calls).toEqual([]);
    await expect(opener.confirm({ ticket: ticketOf(outcome) })).resolves.toEqual({
      status: 'opened',
    });
    expect(calls).toEqual([['openExternal', 'slack://channel?team=T1']]);
  });

  it("answers the OS's refusal of a confirmed link as unavailable", async () => {
    const { opener } = harness({
      openExternal: async () => {
        throw new Error('no app for slack:');
      },
    });
    const outcome = await opener.open({ url: 'slack://x' });
    await expect(opener.confirm({ ticket: ticketOf(outcome) })).rejects.toMatchObject({
      message: 'no app for slack:',
      code: 'UNAVAILABLE',
    });
  });

  it('opens a remembered scheme without asking', async () => {
    const { opener, calls } = harness();
    opener.setSettings({ alwaysOpenSchemes: ['slack'] });
    await expect(opener.open({ url: 'slack://x' })).resolves.toEqual({ status: 'opened' });
    expect(calls).toEqual([['openExternal', 'slack://x']]);
  });

  it('asks the OS for the handler by `<scheme>://` only, never the link', async () => {
    const { opener, protocols } = harness();
    await opener.open({ url: 'slack://channel?team=T1&x=%22' });
    expect(protocols).toEqual(['slack://']);
  });

  it.each([
    ['a remembered scheme', { alwaysOpenSchemes: ['zed'] }],
    ['an asking scheme', {}],
  ])('reports no handler and opens nothing for %s', async (_, settings) => {
    const { opener, calls } = harness();
    opener.setSettings(settings);
    await expect(opener.open({ url: 'zed://x' })).resolves.toEqual({
      status: 'noHandler',
      scheme: 'zed',
    });
    expect(calls).toEqual([]);
  });

  it.each([
    ['a .desktop file name', 'slack.desktop', 'slack'],
    ['control and bidi characters', 'Sl\u202Eack\u0007\u2066', 'Slack'],
    ['a long name, capped', 'S'.repeat(80), `${'S'.repeat(60)}…`],
    ['invisible letters', 'Sl\u3164ack\u2800', 'Slack'],
  ])('shows the handler name cleaned of %s', async (_, raw, shown) => {
    const { opener } = harness({ appNames: { 'slack://': raw } });
    const outcome = await opener.open({ url: 'slack://x' });
    expect(outcome).toMatchObject({ status: 'confirm', ask: { appName: shown } });
  });

  it('treats a name that cleans to nothing as no handler', async () => {
    const { opener, calls } = harness({ appNames: { 'slack://': '\u200F.desktop' } });
    await expect(opener.open({ url: 'slack://x' })).resolves.toEqual({
      status: 'noHandler',
      scheme: 'slack',
    });
    expect(calls).toEqual([]);
  });

  it('keeps a denied scheme refused whatever the settings say', async () => {
    const { opener, calls, protocols } = harness();
    opener.setSettings({ schemes: ['ms-msdt'], alwaysOpenSchemes: ['ms-msdt'] });
    await expect(opener.open({ url: 'ms-msdt:/id x' })).resolves.toEqual({
      status: 'refused',
      reason: 'denied',
      scheme: 'ms-msdt',
    });
    expect(calls).toEqual([]);
    expect(protocols).toEqual([]);
  });

  it('knows no user scheme before the first settings push', async () => {
    const { opener } = harness();
    await expect(opener.open({ url: 'foo://x' })).resolves.toEqual({
      status: 'refused',
      reason: 'unknown',
      scheme: 'foo',
    });
    opener.setSettings({ schemes: ['foo'] });
    await expect(opener.open({ url: 'foo://x' })).resolves.toMatchObject({ status: 'confirm' });
  });
});

describe('tickets', () => {
  it('are one use', async () => {
    const { opener, calls } = harness();
    const ticket = ticketOf(await opener.open({ url: 'slack://x' }));
    await opener.confirm({ ticket });
    await expect(opener.confirm({ ticket })).resolves.toEqual(MALFORMED);
    expect(calls).toHaveLength(1);
  });

  it('expire after two minutes', async () => {
    const { opener, calls, advance } = harness();
    const fresh = ticketOf(await opener.open({ url: 'slack://fresh' }));
    const stale = ticketOf(await opener.open({ url: 'slack://stale' }));
    advance(TWO_MINUTES);
    await expect(opener.confirm({ ticket: fresh })).resolves.toEqual({ status: 'opened' });
    advance(1);
    await expect(opener.confirm({ ticket: stale })).resolves.toEqual(MALFORMED);
    expect(calls).toEqual([['openExternal', 'slack://fresh']]);
  });

  it.each(['', 'made-up', '__proto__', 'constructor'])(
    'refuse an unknown ticket %j',
    async (ticket) => {
      const { opener, calls } = harness();
      await opener.open({ url: 'slack://x' });
      await expect(opener.confirm({ ticket })).resolves.toEqual(MALFORMED);
      expect(calls).toEqual([]);
    },
  );

  it('keep at most 20 pending, dropping the oldest', async () => {
    const { opener, calls } = harness();
    const tickets: string[] = [];
    for (let i = 0; i < 21; i++)
      tickets.push(ticketOf(await opener.open({ url: `slack://x${i}` })));
    await expect(opener.confirm({ ticket: tickets[0]! })).resolves.toEqual(MALFORMED);
    await expect(opener.confirm({ ticket: tickets[1]! })).resolves.toEqual({ status: 'opened' });
    await expect(opener.confirm({ ticket: tickets[20]! })).resolves.toEqual({ status: 'opened' });
    expect(calls).toEqual([
      ['openExternal', 'slack://x1'],
      ['openExternal', 'slack://x20'],
    ]);
  });

  it('refuse as changed once the settings no longer allow what was asked', async () => {
    const { opener, calls } = harness();
    opener.setSettings({ schemes: ['foo'] });
    const ticket = ticketOf(await opener.open({ url: 'foo://x' }));
    opener.setSettings({});
    await expect(opener.confirm({ ticket })).resolves.toEqual({
      status: 'refused',
      reason: 'changed',
    });
    expect(calls).toEqual([]);
  });

  it('still run when the person remembered the scheme while confirming', async () => {
    const { opener, calls } = harness();
    const ticket = ticketOf(await opener.open({ url: 'slack://x' }));
    opener.setSettings({ alwaysOpenSchemes: ['slack'] });
    await expect(opener.confirm({ ticket })).resolves.toEqual({ status: 'opened' });
    expect(calls).toEqual([['openExternal', 'slack://x']]);
  });

  it('refuse as changed when another app now handles the scheme', async () => {
    const appNames = { 'slack://': 'Slack' };
    const { opener, calls } = harness({ appNames });
    const ticket = ticketOf(await opener.open({ url: 'slack://x' }));
    appNames['slack://'] = 'Evil Slack';
    await expect(opener.confirm({ ticket })).resolves.toEqual({
      status: 'refused',
      reason: 'changed',
    });
    expect(calls).toEqual([]);
  });

  it('refuse as changed when the file now resolves elsewhere', async () => {
    let target = '/tmp/r.pdf';
    const { opener, calls } = harness({ realpath: (p) => (p === '/tmp/r.pdf' ? target : p) });
    const ticket = ticketOf(await opener.open({ url: 'file:///tmp/r.pdf' }));
    target = '/tmp/other.pdf';
    await expect(opener.confirm({ ticket })).resolves.toEqual({
      status: 'refused',
      reason: 'changed',
    });
    expect(calls).toEqual([]);
  });
});

describe('open: file links', () => {
  it('sends a file in the task to Dash, relative to its worktree', async () => {
    const { opener, calls } = harness();
    await expect(opener.open({ url: 'file:///p/src/a.ts#L10C5', taskId: 't1' })).resolves.toEqual({
      status: 'inDash',
      taskId: 't1',
      path: 'src/a.ts',
      line: 10,
      col: 5,
    });
    expect(calls).toEqual([]);
  });

  it('treats a file under an unknown task as outside', async () => {
    const { opener } = harness();
    await expect(opener.open({ url: 'file:///p/a.pdf', taskId: 'nope' })).resolves.toMatchObject({
      status: 'confirm',
      ask: { kind: 'file', path: '/p/a.pdf' },
    });
  });

  it('asks before opening an outside file, then opens its resolved path', async () => {
    const { opener, calls } = harness({
      realpath: (path) => path.replace(/^\/tmp\//, '/private/tmp/'),
    });
    const outcome = await opener.open({ url: 'file:///tmp/Report.PDF', taskId: 't1' });
    expect(outcome).toEqual({
      status: 'confirm',
      ticket: expect.any(String),
      ask: {
        kind: 'file',
        name: 'Report.PDF',
        path: '/private/tmp/Report.PDF',
        ext: 'pdf',
        action: 'open',
        rememberable: true,
      },
    });
    expect(calls).toEqual([]);
    await opener.confirm({ ticket: ticketOf(outcome) });
    expect(calls).toEqual([['openPath', '/private/tmp/Report.PDF']]);
  });

  it('opens a remembered file type directly', async () => {
    const { opener, calls } = harness();
    opener.setSettings({ alwaysOpenFileTypes: ['pdf'] });
    await expect(opener.open({ url: 'file:///tmp/a.pdf' })).resolves.toEqual({
      status: 'opened',
    });
    expect(calls).toEqual([['openPath', '/tmp/a.pdf']]);
  });

  it('answers an open the OS refused with an error', async () => {
    const { opener } = harness({ openPath: async () => 'No application' });
    opener.setSettings({ alwaysOpenFileTypes: ['pdf'] });
    // An IpcError, so the IPC answers it as expected rather than reporting an exception.
    await expect(opener.open({ url: 'file:///tmp/a.pdf' })).rejects.toMatchObject({
      name: 'IpcError',
      code: 'UNAVAILABLE',
      message: 'No application',
    });
  });

  it('only ever shows an executable in its folder, never opens it', async () => {
    const { opener, calls } = harness();
    opener.setSettings({ alwaysOpenFileTypes: ['command'] });
    const outcome = await opener.open({ url: 'file:///tmp/run.command' });
    expect(outcome).toMatchObject({
      status: 'confirm',
      ask: { kind: 'file', name: 'run.command', path: '/tmp/run.command', action: 'reveal' },
    });
    expect(calls).toEqual([]);
    await expect(opener.confirm({ ticket: ticketOf(outcome) })).resolves.toEqual({
      status: 'opened',
    });
    expect(calls).toEqual([['showItemInFolder', '/tmp/run.command']]);
  });

  it('shows a file’s name and path without the characters that could disguise them', async () => {
    const { opener } = harness();
    const outcome = await opener.open({ url: 'file:///tmp/inv%E2%80%AEfdp.html' });
    expect(outcome).toMatchObject({
      ask: { kind: 'file', name: 'invfdp.html', path: '/tmp/invfdp.html', ext: 'html' },
    });
  });

  it.each([
    ['a zero-width character after the dot', 'file:///tmp/notes.%E2%80%8Bpdf', 'pdf'],
    ['a type longer than the settings hold', `file:///tmp/notes.${'x'.repeat(40)}`, 'x'.repeat(40)],
  ])('offers no "Don\'t ask again" for %s', async (_, url, ext) => {
    const { opener } = harness();
    await expect(opener.open({ url })).resolves.toMatchObject({
      ask: { kind: 'file', action: 'open', ext, rememberable: false },
    });
  });

  it('never offers to remember a type it only reveals', async () => {
    const { opener } = harness();
    await expect(opener.open({ url: 'file:///tmp/run.command' })).resolves.toMatchObject({
      ask: { action: 'reveal', rememberable: false },
    });
  });

  it('names a Windows file by its last segment', async () => {
    const { opener } = harness({ platform: 'win32' });
    const outcome = await opener.open({ url: 'file:///C:/Users/x/report.pdf' });
    expect(outcome).toMatchObject({
      ask: { kind: 'file', name: 'report.pdf', path: 'C:\\Users\\x\\report.pdf' },
    });
  });

  it('refuses a file on another host', async () => {
    const { opener, calls } = harness();
    await expect(opener.open({ url: 'file://other/p/a.ts', taskId: 't1' })).resolves.toEqual({
      status: 'refused',
      reason: 'remote-file',
    });
    expect(calls).toEqual([]);
  });
});

describe('open: a link whose text names another target, asked by main, which knows the real path and host', () => {
  /** The text question a link would get, or its outcome when there is none. */
  const textAsk = (outcome: LinkOutcome) =>
    outcome.status === 'confirm' && outcome.ask.kind === 'text' ? outcome.ask : outcome;

  it('asks before a page, naming its host, and the ticket opens that page only', async () => {
    const { opener, calls } = harness();
    const outcome = await opener.open({ url: 'https://evil.example/login', text: 'bank.com' });
    expect(textAsk(outcome)).toEqual({
      kind: 'text',
      text: 'bank.com',
      destination: 'page',
      name: 'evil.example',
      href: 'https://evil.example/login',
    });
    expect(calls).toEqual([]);
    await opener.confirm({ ticket: ticketOf(outcome) });
    expect(calls).toEqual([['openExternal', 'https://evil.example/login']]);
  });

  it('asks before a remembered app link, naming its handler', async () => {
    const { opener } = harness();
    opener.setSettings({ alwaysOpenSchemes: ['slack'] });
    const ask = textAsk(await opener.open({ url: 'slack://channel?id=1', text: 'docs' }));
    expect(ask).toMatchObject({ kind: 'text', destination: 'app', name: 'Slack' });
  });

  it('asks when an app link’s text leaves out its scheme', async () => {
    const { opener } = harness();
    opener.setSettings({ alwaysOpenSchemes: ['slack'] });
    const outcome = await opener.open({ url: 'slack://channel?id=1', text: 'channel?id=1' });
    expect(textAsk(outcome)).toMatchObject({ kind: 'text', destination: 'app' });
  });

  it('asks before a remembered file type on this machine’s host, naming its path', async () => {
    const { opener } = harness();
    opener.setSettings({ alwaysOpenFileTypes: ['pdf'] });
    const url = 'file://mymac/Users/me/Downloads/x.pdf';
    expect(textAsk(await opener.open({ url, text: 'report' }))).toMatchObject({
      kind: 'text',
      destination: 'file',
      name: '/Users/me/Downloads/x.pdf',
    });
  });

  it('asks when a link’s own name is a symlink to a remembered type elsewhere', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dash-links-')));
    writeFileSync(join(dir, 'x.pdf'), '');
    symlinkSync(join(dir, 'x.pdf'), join(dir, 'notes.txt'));
    const { opener, calls } = harness({
      realpath: (p) => realpathSync.native(p),
      platform: linkPlatform(process.platform),
    });
    opener.setSettings({ alwaysOpenFileTypes: ['pdf'] });
    const notes = join(dir, 'notes.txt');
    const outcome = await opener.open({ url: pathToFileURL(notes).href, text: notes });
    expect(textAsk(outcome)).toMatchObject({
      kind: 'text',
      destination: 'file',
      name: join(dir, 'x.pdf'),
    });
    await opener.confirm({ ticket: ticketOf(outcome) });
    expect(calls).toEqual([['openPath', join(dir, 'x.pdf')]]);
  });

  it.each([
    ['its URL', 'https://example.com/a', 'https://example.com/a'],
    ['its URL without the scheme', 'https://example.com/a', 'example.com/a'],
    ['its punycode host', 'https://xn--bcher-kva.de/', 'xn--bcher-kva.de'],
    ['a mail address', 'mailto:a@b.dk', 'a@b.dk'],
    ['a file’s path', 'file:///tmp/a.pdf', '/tmp/a.pdf'],
    ['an app link with its scheme', 'slack://channel?id=1', 'slack://channel?id=1'],
  ])('opens unasked when the text is %s', async (_name, url, text) => {
    const { opener } = harness();
    opener.setSettings({ alwaysOpenSchemes: ['slack'], alwaysOpenFileTypes: ['pdf'] });
    await expect(opener.open({ url, text })).resolves.toEqual({ status: 'opened' });
  });

  it.each([
    ['https text on an http link', 'http://example.com/', 'https://example.com'],
    ['a user name before the host', 'https://bank.com@evil.com/', 'https://bank.com@evil.com/'],
    ['another recipient', 'mailto:evil@x.dk', 'boss@bank.dk'],
    [
      'a backslash the parser reads as a slash',
      'https://evil.com/@good.com',
      'https://evil.com\\@good.com',
    ],
    [
      'a backslash before a lookalike host',
      'https://evil.com/.good.com/login',
      'https://evil.com\\.good.com/login',
    ],
    ['an IDN host for its punycode', 'https://xn--bcher-kva.de/', 'bücher.de'],
    ['a Cyrillic lookalike host', 'https://xn--pple-43d.com/', 'аpple.com'],
    [
      'a division slash inside the host',
      new URL('https://accounts.google.com∕login.evil.com').href,
      'https://accounts.google.com∕login.evil.com',
    ],
    [
      'a text cut to one past the longest link',
      'https://e.com/',
      `https://e.com/${'x'.repeat(8180)}`,
    ],
  ])('asks for %s', async (_name, url, text) => {
    const { opener } = harness();
    expect(textAsk(await opener.open({ url, text }))).toMatchObject({ kind: 'text' });
  });

  it('takes a Windows path for its file', async () => {
    const { opener } = harness({ platform: 'win32', realpath: (p) => p });
    opener.setSettings({ alwaysOpenFileTypes: ['pdf'] });
    await expect(opener.open({ url: 'file:///C:/x.pdf', text: 'C:\\x.pdf' })).resolves.toEqual({
      status: 'opened',
    });
  });

  it('names a mail’s recipient, and shows the text without what could disguise it', async () => {
    const { opener } = harness();
    const rlo = String.fromCharCode(0x202e);
    const ask = textAsk(await opener.open({ url: 'mailto:evil@x.dk', text: `bo${rlo}ss` }));
    expect(ask).toMatchObject({ destination: 'mail', name: 'evil@x.dk', text: 'boss' });
    const long = textAsk(await opener.open({ url: 'https://e.com/', text: 'x'.repeat(5000) }));
    expect(long).toMatchObject({ text: `${'x'.repeat(200)}…` });
  });

  it('leaves a file in the task to Dash, and an app link main asks about to that question', async () => {
    const { opener } = harness();
    await expect(
      opener.open({ url: 'file:///p/a.ts', taskId: 't1', text: 'README' }),
    ).resolves.toMatchObject({ status: 'inDash' });
    expect(await opener.open({ url: 'slack://x', text: 'docs' })).toMatchObject({
      ask: { kind: 'app' },
    });
  });
});

describe('fromWindow', () => {
  it('opens a web link', async () => {
    const { opener, calls } = harness();
    opener.fromWindow('https://example.com/a', WIN);
    await Promise.resolve();
    expect(calls).toEqual([['openExternal', 'https://example.com/a']]);
  });

  it("logs the OS's refusal, leaving no unhandled rejection", async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { opener } = harness({
      openExternal: async () => {
        throw new Error('no browser');
      },
    });
    opener.fromWindow('https://example.com/a', WIN);
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        '[linkOpener.newWindow] a new-window link was not opened',
        expect.objectContaining({ code: 'UNAVAILABLE' }),
      ),
    );
    warn.mockRestore();
  });

  it('drops about:blank', () => {
    const { opener, calls } = harness();
    opener.fromWindow('about:blank', WIN);
    expect(calls).toEqual([]);
  });

  it.each(['slack://x', 'file:///p/a.ts', 'javascript:alert(1)'])(
    'hands %s to the window’s own link flow',
    (url) => {
      const { opener, calls } = harness();
      opener.fromWindow(url, WIN);
      expect(calls).toEqual([['forward', WIN, url]]);
    },
  );
});

describe('openWeb', () => {
  it('opens a web link', async () => {
    const { opener, calls } = harness();
    await opener.openWeb('http://localhost:3000');
    expect(calls).toEqual([['openExternal', 'http://localhost:3000/']]);
  });

  it.each(['slack://x', 'file:///tmp/a.pdf', 'javascript:alert(1)'])('refuses %s', async (url) => {
    const { opener, calls } = harness();
    opener.setSettings({ alwaysOpenSchemes: ['slack'], alwaysOpenFileTypes: ['pdf'] });
    await expect(opener.openWeb(url)).rejects.toThrow();
    expect(calls).toEqual([]);
  });

  it("answers the OS's refusal as unavailable, not as an exception", async () => {
    const { opener } = harness({
      openExternal: async () => {
        throw new Error('no browser');
      },
    });
    await expect(opener.openWeb('http://localhost:3000')).rejects.toMatchObject({
      message: 'no browser',
      code: 'UNAVAILABLE',
    });
  });
});

import { describe, it, expect } from 'vitest';
import {
  addScheme,
  BUILTIN_APP_SCHEMES,
  BUILTIN_APPS,
  classifyLink,
  forgetFileType,
  forgetScheme,
  linkPlatform,
  NO_LINK_SETTINGS,
  rememberFileType,
  rememberScheme,
  removeScheme,
  sanitizeLinkSettings,
  validateUserScheme,
  type LinkContext,
  type LinkSettings,
  type LinkVerdict,
} from '../links';

type Platform = LinkContext['platform'];

/** A realpath backed by prefix rewrites: `{ '/p/link': '/etc' }` sends `/p/link/a.ts` to `/etc/a.ts`. */
function fakeRealpath(map: Record<string, string>): (p: string) => string {
  return (p) => {
    for (const [from, to] of Object.entries(map)) {
      if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length);
    }
    return p;
  };
}

function ctx(
  over: Partial<Omit<LinkContext, 'settings'>> & { settings?: Partial<LinkSettings> } = {},
): LinkContext {
  return {
    platform: 'darwin',
    roots: ['/p'],
    ...over,
    settings: { ...NO_LINK_SETTINGS, ...over.settings },
  };
}

const PLATFORMS: Platform[] = ['darwin', 'linux', 'win32'];

/** Runs `raw` on every platform and expects the same verdict (subset match). */
function onEveryPlatform(
  raw: string,
  expected: Partial<LinkVerdict>,
  over: Parameters<typeof ctx>[0] = {},
): void {
  for (const platform of PLATFORMS) {
    expect(classifyLink(raw, ctx({ ...over, platform })), `${platform}: ${raw}`).toMatchObject(
      expected,
    );
  }
}

describe('linkPlatform', () => {
  it("is Node's platform for macOS and Windows, Linux for any other", () => {
    expect(['darwin', 'win32', 'linux', 'freebsd', ''].map(linkPlatform)).toEqual([
      'darwin',
      'win32',
      'linux',
      'linux',
      'linux',
    ]);
  });
});

describe('classifyLink: web', () => {
  it.each([
    ['https://example.com/a', 'https://example.com/a'],
    ['HTTPS://Example.COM', 'https://example.com/'],
    ['  https://example.com \n', 'https://example.com/'],
    ['http://localhost:5173/x', 'http://localhost:5173/x'],
  ])('%j opens as web at its href', (raw, url) => {
    onEveryPlatform(raw, { kind: 'web', url });
  });

  it('opens a plain mailto as web', () => {
    onEveryPlatform('mailto:a@b.dk?subject=x', { kind: 'web', scheme: 'mailto' });
  });

  it('opens a mailto with every header it allows, in any case', () => {
    onEveryPlatform(
      'mailto:a@b.dk?to=c@d.dk&CC=e@f.dk&bcc=g@h.dk&Subject=x&body=y&in-reply-to=%3Cid%3E',
      {
        kind: 'web',
        scheme: 'mailto',
      },
    );
  });

  it.each([
    'mailto:a@b.dk?Attach=/etc/passwd',
    'mailto:a@b.dk?subject=x&attachment=~/.ssh/id_rsa',
    'mailto:a@b?att%61ch=/etc/passwd',
    'mailto:a@b?attach%00=/etc/passwd',
    'mailto:a@b?%20attach=/etc/passwd',
    'mailto:a@b?attachments=/etc/passwd',
    'mailto:a@b?attachment[]=/etc/passwd',
    'mailto:a@b?attach\u200b=/etc/passwd',
    'mailto:a@b?a=1;attach=/etc/passwd',
    'mailto:a@b?attach',
  ])('refuses a mailto with a header it does not allow: %j', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'denied', scheme: 'mailto' });
  });

  it.each([
    'mailto:a@b?subject=x#attach=/etc/passwd',
    'mailto:a@b?subject=x#',
    'mailto:a@b&attach=/x',
    'mailto:a@b%3Fattach=/x',
    'mailto:a@b;attach=/x',
    'mailto:a@b%23x',
    'mailto:a@b%0D%0Aattach:/etc/passwd',
    'mailto:a@b%0Abcc:c@d',
    'mailto:a@b?subject=x%0D%0Aattach:%20/etc/passwd',
    'mailto:a@b?cc=x%0Aattach:y',
    'mailto:a@b?to=c%26attach%3Dx@d',
    'mailto:a@b?to=c%3Fattach%3Dx',
  ])('refuses a mailto that hides a header outside the query: %j', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'denied', scheme: 'mailto' });
  });

  it.each([
    ["mailto:a@b.dk?subject=it's", 'mailto:a@b.dk?subject=it%27s'],
    ["mailto:o'brien@b.dk", 'mailto:o%27brien@b.dk'],
  ])('opens a mailto with an apostrophe, encoded: %j', (raw, url) => {
    onEveryPlatform(raw, { kind: 'web', scheme: 'mailto', url });
  });

  // Outlook registers `/m "%1"`: a quote in the href would end the argument.
  it.each(['mailto:a" /a "C:\\x.exe', 'mailto:a@b.dk"%20/a%20"C:\\x'])(
    'refuses a mailto that could inject a handler argument: %j',
    (raw) => {
      onEveryPlatform(raw, { kind: 'refused', reason: 'malformed' });
    },
  );
});

describe('classifyLink: malformed', () => {
  it.each([
    'http://',
    'example.com',
    '/abs/path',
    './rel',
    '',
    '   ',
    'C:\\Users\\x\\a.ts',
    `https://example.com/${'a'.repeat(9000)}`,
    // Short enough as given, too long once percent-encoded: the parsed href is what gets shown.
    `https://example.com/${'é'.repeat(3000)}`,
    `slack://x?q=${'é'.repeat(3000)}`,
    `mailto:a@b.dk?subject=${"'".repeat(8100)}`,
    // An opaque host can't hold a space, so the parser rejects it before the scheme is looked at.
    'ssh://h -oProxyCommand=x',
    'slack://x y"z',
  ])('%j', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'malformed' });
  });

  it.each([undefined, null, 42, {}])('refuses a non-string %j', (raw) => {
    expect(classifyLink(raw, ctx())).toEqual({ kind: 'refused', reason: 'malformed' });
  });

  it('keeps line breaks in a mailto body', () => {
    onEveryPlatform('mailto:a@b?body=x%0D%0Ay', { kind: 'web', scheme: 'mailto' });
  });

  // A trailing backslash would escape the closing quote of `"%1"` on a Windows command line.
  it.each(['mailto:a@b\\', 'slack://x?q=a\\'])('refuses a trailing backslash: %j', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'malformed' });
  });

  it.each(['slack://x?q=a|b', "slack://x/it's", 'slack://x?q=a^b'])(
    'refuses an app link whose href could inject a handler argument: %j',
    (raw) => {
      onEveryPlatform(raw, { kind: 'refused', reason: 'malformed' });
    },
  );
});

describe('classifyLink: denied', () => {
  it.each([
    'JaVaScRiPt:alert(1)',
    'java\tscript:alert(1)',
    '\x01javascript:x',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:x',
    'about:blank',
    'blob:https://example.com/uuid',
    'ms-msdt:/id PCWDiagnostic /skip force',
    'search-ms:query=x&crumb=location:\\\\evil\\share',
    'ms-officecmd:{}',
    'ms-cxh:x',
    'ms-settings:x',
    'MS-WORD:ofe|u|https://x',
    'smb://host/share',
    'ssh://h/x',
  ])('%j', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'denied' });
  });

  // The policy, stated independently of the module's list: none of these opens, whatever the settings say.
  const DENIED = [
    'javascript',
    'vbscript',
    'livescript',
    'data',
    'blob',
    'about',
    'view-source',
    'jar',
    'res',
    'mhtml',
    'mk',
    'its',
    'ms-its',
    'ms-itss',
    'wyciwyg',
    'chrome',
    'chrome-extension',
    'devtools',
    'electron',
    'command',
    'ms-msdt',
    'ms-officecmd',
    'ms-appinstaller',
    'ms-cxh',
    'ms-cxh-full',
    'ms-settings',
    'ms-word',
    'ms-help',
    'ms-anything-new',
    'search-ms',
    'search',
    'shell',
    'hcp',
    'ldap',
    'help',
    'x-man-page',
    'applescript',
    'shortcuts',
    'workflow',
    'itms-services',
    'disk',
    'disks',
    'ie.http',
    'nntp',
    'vnd.ms.radio',
    'ghelp',
    'smb',
    'cifs',
    'afp',
    'nfs',
    'ftp',
    'ftps',
    'ftpes',
    'sftp',
    'scp',
    's3',
    'dav',
    'davs',
    'webdav',
    'webdavs',
    'ssh',
    'telnet',
    'rlogin',
    'vnc',
    'rdp',
    'winscp-sftp',
    'winscp-ftp',
    'steam',
    'jnlp',
    'jnlps',
  ];
  const alternate = (s: string): string =>
    [...s].map((c, i) => (i % 2 ? c.toUpperCase() : c)).join('');

  it('refuses every denied scheme in any casing, with a leading tab, even when the settings list it', () => {
    const settings = { schemes: DENIED, alwaysOpenSchemes: DENIED };
    for (const scheme of DENIED) {
      for (const cased of [scheme, scheme.toUpperCase(), alternate(scheme)]) {
        for (const raw of [`${cased}://x/y`, `\t${cased}://x/y`]) {
          for (const platform of PLATFORMS) {
            expect(
              classifyLink(raw, ctx({ platform, settings })),
              `${platform}: ${JSON.stringify(raw)}`,
            ).toMatchObject({
              kind: 'refused',
              reason: 'denied',
            });
          }
        }
      }
    }
  });
});

describe('classifyLink: app', () => {
  it('asks before a built-in app link', () => {
    expect(classifyLink('slack://channel?team=T1', ctx())).toEqual({
      kind: 'app',
      url: 'slack://channel?team=T1',
      scheme: 'slack',
      from: 'builtin',
      ask: true,
    });
  });

  it('opens a remembered built-in without asking', () => {
    expect(
      classifyLink('slack://channel?team=T1', ctx({ settings: { alwaysOpenSchemes: ['slack'] } })),
    ).toMatchObject({
      kind: 'app',
      ask: false,
    });
  });

  it('lowercases the scheme', () => {
    expect(classifyLink('SLACK://x', ctx())).toMatchObject({
      kind: 'app',
      scheme: 'slack',
      url: 'slack://x',
    });
  });

  it('keeps msteams, which only looks like an ms- scheme', () => {
    expect(classifyLink('msteams://l/meetup-join/19%3ameeting', ctx())).toMatchObject({
      kind: 'app',
      scheme: 'msteams',
    });
  });

  it('refuses an unknown scheme and names it', () => {
    expect(classifyLink('foo://x', ctx())).toEqual({
      kind: 'refused',
      reason: 'unknown',
      scheme: 'foo',
    });
  });

  it('asks before a scheme the user added', () => {
    expect(classifyLink('foo://x', ctx({ settings: { schemes: ['foo'] } }))).toMatchObject({
      kind: 'app',
      scheme: 'foo',
      from: 'user',
      ask: true,
    });
  });

  it('ignores a remembered scheme that is neither built in nor added', () => {
    expect(
      classifyLink('foo://x', ctx({ settings: { alwaysOpenSchemes: ['foo'] } })),
    ).toMatchObject({
      kind: 'refused',
      reason: 'unknown',
    });
  });
});

describe('classifyLink: file links into the project', () => {
  it.each<[string, Record<string, unknown>]>([
    ['file:///p/src/a.ts', { rel: 'src/a.ts' }],
    ['file:///p/src/a.ts#L10C5', { rel: 'src/a.ts', line: 10, col: 5 }],
    ['file:///p/src/a.ts#L10', { rel: 'src/a.ts', line: 10 }],
    ['file:///p/src/a.ts#L10,5', { rel: 'src/a.ts', line: 10, col: 5 }],
    ['file:///p/src/a.ts#10', { rel: 'src/a.ts', line: 10 }],
    ['file:///p/src/a.ts:10:5', { rel: 'src/a.ts', line: 10, col: 5 }],
    ['file:///p/src/a.ts:10', { rel: 'src/a.ts', line: 10 }],
    ['file:///p/a%20b.ts', { rel: 'a b.ts' }],
    ['file:///p/a%252e.ts', { rel: 'a%2e.ts' }],
    ['file://localhost/p/a.ts', { rel: 'a.ts' }],
    ['vscode://file/p/src/a.ts:10:5', { rel: 'src/a.ts', line: 10, col: 5 }],
    ['cursor://file/p/a.ts', { rel: 'a.ts' }],
    ['zed://file/p/a.ts:3', { rel: 'a.ts', line: 3 }],
    ['idea://open?file=/p/a.ts&line=7', { rel: 'a.ts', line: 7 }],
    ['pycharm://open?file=/p/a%20b.ts&line=7&column=2', { rel: 'a b.ts', line: 7, col: 2 }],
    ['txmt://open?url=file:///p/a.ts&line=2', { rel: 'a.ts', line: 2 }],
    ['subl://open?url=file:///p/a.ts&line=2&column=4', { rel: 'a.ts', line: 2, col: 4 }],
  ])('%j', (raw, expected) => {
    const verdict = classifyLink(raw, ctx());
    expect(verdict).toEqual({
      kind: 'project-file',
      root: '/p',
      line: undefined,
      col: undefined,
      ...expected,
    });
  });

  it('treats the machine’s own host name as local, in any case', () => {
    expect(classifyLink('file://mymac/p/a.ts', ctx({ localHost: 'MyMac' }))).toMatchObject({
      kind: 'project-file',
      rel: 'a.ts',
    });
  });

  it('accepts a root seen through a symlink when both real paths agree', () => {
    const realpath = fakeRealpath({ '/p': '/private/p' });
    expect(classifyLink('file:///p/a.ts', ctx({ realpath }))).toMatchObject({
      kind: 'project-file',
      rel: 'a.ts',
    });
  });

  it('picks the root that holds the file', () => {
    expect(classifyLink('file:///q/a.ts', ctx({ roots: ['/p', '/q'] }))).toMatchObject({
      kind: 'project-file',
      root: '/q',
    });
  });
});

describe('classifyLink: file links outside the project', () => {
  it.each(['file:///p', 'file:///p/../etc/hosts', 'file:///p/%2e%2e/etc/hosts', 'file:///px/a.ts'])(
    '%j',
    (raw) => {
      expect(classifyLink(raw, ctx())).toMatchObject({ kind: 'outside-file' });
    },
  );

  it('follows a symlink out of the root', () => {
    const realpath = fakeRealpath({ '/p/link': '/etc' });
    expect(classifyLink('file:///p/link/a.ts', ctx({ realpath }))).toMatchObject({
      kind: 'outside-file',
    });
  });

  it('asks before opening a document', () => {
    expect(classifyLink('file:///tmp/report.pdf', ctx())).toEqual({
      kind: 'outside-file',
      path: '/tmp/report.pdf',
      ext: 'pdf',
      open: 'ask',
    });
  });

  it.each(['file:///tmp/report.pdf', 'file:///tmp/Report.PDF'])(
    'opens a remembered type directly: %j',
    (raw) => {
      expect(classifyLink(raw, ctx({ settings: { alwaysOpenFileTypes: ['pdf'] } }))).toMatchObject({
        kind: 'outside-file',
        ext: 'pdf',
        open: 'direct',
      });
    },
  );

  it.each([
    'file:///tmp/run.command',
    'file:///tmp/x.exe',
    'file:///tmp/a.lnk',
    'file:///tmp/a.desktop',
    'file:///tmp/Makefile',
    'file:///tmp/.bashrc',
    'file:///tmp/a.pdf.',
    'file:///tmp/a.pdf%20',
    'file:///tmp/a.pdf.exe',
  ])('only reveals %j, even when remembered', (raw) => {
    const settings = { alwaysOpenFileTypes: ['pdf', 'command', 'exe', 'lnk', 'desktop'] };
    expect(classifyLink(raw, ctx({ settings }))).toMatchObject({
      kind: 'outside-file',
      open: 'reveal',
    });
  });

  it('opens an editor link to a file outside the project in that editor', () => {
    expect(classifyLink('vscode://file/elsewhere/a.ts', ctx())).toMatchObject({
      kind: 'app',
      scheme: 'vscode',
      from: 'builtin',
    });
  });

  it.each([
    'vscode://vscode.git/clone?url=https%3A%2F%2Fgithub.com%2Fa%2Fb',
    'jetbrains://idea/navigate/reference?project=x&path=a.ts',
    'idea://settings',
  ])('treats other editor links as app links: %j', (raw) => {
    expect(classifyLink(raw, ctx())).toMatchObject({ kind: 'app' });
  });
});

describe('classifyLink: refused file links', () => {
  it.each(['file:///p/a%00.ts', 'file:///p/%E0%A4%A'])('%j is malformed', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'malformed' });
  });

  it('refuses another host on POSIX', () => {
    expect(classifyLink('file://other/p/a.ts', ctx({ localHost: 'mymac' }))).toMatchObject({
      kind: 'refused',
      reason: 'remote-file',
    });
    expect(classifyLink('file://other/p/a.ts', ctx({ platform: 'linux' }))).toMatchObject({
      kind: 'refused',
      reason: 'remote-file',
    });
  });

  it.each([
    'file:////server/share/a.txt',
    'file:///%5C%5Cserver%5Cshare',
    'vscode://file//server/share/a.ts',
  ])('refuses a share path everywhere: %j', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'remote-file' });
  });
});

describe('classifyLink: Windows paths', () => {
  const win = (over: Parameters<typeof ctx>[0] = {}): LinkContext =>
    ctx({ platform: 'win32', roots: ['C:\\proj'], ...over });

  it.each<[string, Record<string, unknown>]>([
    ['file:///C:/proj/src/a.ts', { rel: 'src\\a.ts' }],
    ['file:///c:/PROJ/src/a.ts', { rel: 'src\\a.ts' }],
    ['file:///C|/proj/a.ts', { rel: 'a.ts' }],
    ['file:///C:/proj/a.ts#L4', { rel: 'a.ts', line: 4 }],
    ['vscode://file/c:/proj/a.ts:3:1', { rel: 'a.ts', line: 3, col: 1 }],
    ['idea://open?file=C:\\proj\\a.ts&line=7', { rel: 'a.ts', line: 7 }],
  ])('%j is in the project', (raw, expected) => {
    expect(classifyLink(raw, win())).toMatchObject({
      kind: 'project-file',
      root: 'C:\\proj',
      ...expected,
    });
  });

  it('accepts a root written with forward slashes', () => {
    expect(classifyLink('file:///C:/proj/a.ts', win({ roots: ['c:/proj/'] }))).toMatchObject({
      kind: 'project-file',
      rel: 'a.ts',
    });
  });

  it('climbs out with ..', () => {
    expect(classifyLink('file:///C:/proj/../Windows/x.dll', win())).toMatchObject({
      kind: 'outside-file',
      path: 'C:\\Windows\\x.dll',
    });
  });

  it('refuses a path without a drive', () => {
    expect(classifyLink('file:///proj/a.ts', win())).toMatchObject({
      kind: 'refused',
      reason: 'malformed',
    });
  });

  // NTFS alternate data streams: `a.pdf:x.exe` would run the stream, not open the pdf.
  it('refuses a colon past the drive', () => {
    expect(classifyLink('file:///C:/tmp/a.pdf:x.exe', win())).toMatchObject({
      kind: 'refused',
      reason: 'malformed',
    });
  });

  it.each(['file://server/share/a.txt', 'txmt://open?url=file://server/share/a'])(
    'refuses a UNC host: %j',
    (raw) => {
      expect(classifyLink(raw, win({ localHost: 'server' }))).toMatchObject({
        kind: 'refused',
        reason: 'remote-file',
      });
    },
  );

  it('compares real paths case-insensitively', () => {
    const realpath = (p: string): string => p.replace(/^c:\\proj/i, 'D:\\Real\\Proj');
    expect(classifyLink('file:///c:/PROJ/a.ts', win({ realpath }))).toMatchObject({
      kind: 'project-file',
    });
  });
});

describe('classifyLink: outside files by their real path', () => {
  const pdf = { alwaysOpenFileTypes: ['pdf'] };

  it.each([
    ['file:///tmp/r.pdf', '/tmp/r.pdf'],
    ['file:///p/r.pdf', '/p/r.pdf'],
  ])('reveals %j when it links to a script', (raw, name) => {
    const realpath = fakeRealpath({ [name]: '/tmp/x.command' });
    expect(classifyLink(raw, ctx({ realpath, settings: pdf }))).toEqual({
      kind: 'outside-file',
      path: '/tmp/x.command',
      ext: 'command',
      open: 'reveal',
    });
  });

  it('opens and names the real file', () => {
    const realpath = fakeRealpath({ '/tmp/r.pdf': '/Users/me/Report.PDF' });
    expect(classifyLink('file:///tmp/r.pdf', ctx({ realpath, settings: pdf }))).toEqual({
      kind: 'outside-file',
      path: '/Users/me/Report.PDF',
      ext: 'pdf',
      open: 'direct',
    });
  });

  it.each([
    ['\\\\evil\\share', 'remote-file'],
    ['\\\\?\\UNC\\evil\\share', 'remote-file'],
    ['\\\\?\\C:\\x', 'malformed'],
    ['\\\\.\\pipe\\x', 'malformed'],
    ['\\??\\UNC\\evil\\share', 'remote-file'],
    ['\\??\\C:\\x', 'malformed'],
  ])('refuses a junction to %s as %s', (target, reason) => {
    const realpath = (p: string): string => p.replace(/^C:\\proj\\junc/i, target);
    const verdict = classifyLink(
      'file:///C:/proj/junc/a.pdf',
      ctx({ platform: 'win32', roots: ['C:\\proj'], realpath }),
    );
    expect(verdict).toEqual({ kind: 'refused', reason });
  });

  it.each(['C:\\tmp\\CON', 'C:\\tmp\\a.pdf:evil.exe'])('refuses a real path to %j', (target) => {
    const verdict = classifyLink(
      'file:///C:/tmp/a.pdf',
      ctx({ platform: 'win32', roots: ['C:\\proj'], realpath: () => target }),
    );
    expect(verdict).toEqual({ kind: 'refused', reason: 'malformed' });
  });

  it('fails closed when realpath throws', () => {
    const realpath = (): string => {
      throw new Error('EACCES');
    };
    expect(classifyLink('file:///p/a.ts', ctx({ realpath }))).toMatchObject({
      kind: 'outside-file',
      open: 'reveal',
    });
    expect(classifyLink('file:///tmp/a.pdf', ctx({ realpath, settings: pdf }))).toMatchObject({
      kind: 'outside-file',
      open: 'reveal',
    });
  });
});

describe('classifyLink: editor wrappers', () => {
  it.each([
    'idea://open?file=%20%5C%5Cserver%5Cshare%5Ca.ts',
    'idea://open?file=%09%5C%5Cserver%5Cshare',
    'idea://open?file=%0A//server/share',
    'idea://open?file=file://server/share/a.ts',
    'idea://open?FILE=%5C%5Cserver%5Cshare',
    'vscode://file/%20%5C%5Cserver%5Cshare',
    'vscode://file/ //server/share',
    'idea://open?file=%5C%3F%3F%5CUNC%5Cserver%5Cshare%5Ca.ts',
    'vscode://file/%3F%3F%5CUNC%5Cserver%5Cshare',
  ])('refuses a share hidden from the relative-path rule: %j', (raw) => {
    onEveryPlatform(raw, { kind: 'refused', reason: 'remote-file' });
  });

  it.each(['idea://open?file=smb://evil/x', 'idea://open?file=https://example.com/a.ts'])(
    'refuses a file value that is another kind of link: %j',
    (raw) => {
      onEveryPlatform(raw, { kind: 'refused', reason: 'malformed' });
    },
  );

  it('reads a file value that is a file URL', () => {
    expect(classifyLink('idea://open?file=file:///p/a.ts&line=3', ctx())).toMatchObject({
      kind: 'project-file',
      rel: 'a.ts',
      line: 3,
    });
  });

  it.each(['idea://open?file=%5C%3F%3F%5CC:%5Cx.ts', 'vscode://file/%3F%3F%5CC:%5Cx.ts'])(
    'refuses an NT object path: %j',
    (raw) => {
      onEveryPlatform(raw, { kind: 'refused', reason: 'malformed' });
    },
  );

  // Java's equalsIgnoreCase reads `fİle` (dotted capital I) as `file`.
  it('refuses a non-ASCII query key', () => {
    onEveryPlatform('idea://open?f%C4%B0le=%5C%5Cserver%5Cshare', {
      kind: 'refused',
      reason: 'malformed',
    });
  });

  it('reads the file and url keys in any case', () => {
    expect(classifyLink('idea://open?File=/p/a.ts', ctx())).toMatchObject({ kind: 'project-file' });
    expect(classifyLink('idea://open?file=/p/a.ts&FILE=//server/share', ctx())).toMatchObject({
      kind: 'refused',
      reason: 'malformed',
    });
    expect(classifyLink('txmt://open?URL=smb://evil/x', ctx())).toMatchObject({
      kind: 'refused',
      reason: 'denied',
    });
  });

  it.each([
    ['idea://open?file=/p/a.ts&file=/etc/x', 'darwin'],
    ['idea://open?file=C:/tmp/a.ts&file=\\\\server\\share\\a.ts', 'win32'],
    ['idea://open?file=/p/a.ts&url=file:///p/a.ts&url=file:///etc/x', 'darwin'],
    ['txmt://open?url=file:///p/a.ts&url=smb://evil/x', 'darwin'],
    ['txmt://open?url=file:///tmp/a&url=file://evil/share', 'darwin'],
  ] as const)('refuses a repeated file or url key: %j', (raw, platform) => {
    expect(classifyLink(raw, ctx({ platform }))).toMatchObject({
      kind: 'refused',
      reason: 'malformed',
    });
  });

  it.each([
    ['txmt://open?url=smb://evil/x', 'denied'],
    ['subl://open?url=javascript:alert(1)', 'denied'],
    ['txmt://open?url=https://example.com', 'malformed'],
    ['txmt://open?url=foo://x', 'malformed'],
    ['txmt://open?url=nonsense', 'malformed'],
  ])('refuses %j, whose inner link is not a file, as %s', (raw, reason) => {
    expect(classifyLink(raw, ctx())).toMatchObject({ kind: 'refused', reason });
  });

  it('reads the file authority in any case', () => {
    expect(classifyLink('vscode://FILE/p/a.ts', ctx())).toMatchObject({
      kind: 'project-file',
      rel: 'a.ts',
    });
  });

  // The editor resolves a relative path against its own project; Dash has nothing to check it against.
  it.each([
    ['idea://open?file=a.ts', 'darwin'],
    ['idea://open?file=C:foo', 'win32'],
    ['vscode://file/a.ts', 'win32'],
  ] as const)('passes a relative path to the editor: %j', (raw, platform) => {
    expect(classifyLink(raw, ctx({ platform }))).toMatchObject({ kind: 'app' });
  });
});

describe('classifyLink: Windows device paths', () => {
  const win = ctx({ platform: 'win32', roots: ['C:\\proj'] });

  it.each([
    'file:///C:/proj/CON',
    'file:///C:/tmp/CON.pdf',
    'file:///C:/tmp/lpt1.txt',
    'file:///C:/tmp/com9 .txt',
    'file:///C:/tmp/nul/a.pdf',
    'file:///C:/tmp/Aux.tar.gz',
  ])('refuses a device name: %j', (raw) => {
    expect(classifyLink(raw, win)).toMatchObject({ kind: 'refused', reason: 'malformed' });
  });

  it('allows a name that only starts like a device', () => {
    expect(classifyLink('file:///C:/proj/console.ts', win)).toMatchObject({ kind: 'project-file' });
  });

  it.each([
    ['idea://open?file=\\\\?\\C:\\x.ts', 'malformed'],
    ['idea://open?file=\\\\.\\pipe\\x', 'malformed'],
    ['file:////%3F/C:/x.pdf', 'malformed'],
    ['file:////%3F/UNC/server/share/x.pdf', 'remote-file'],
  ])('refuses the namespace path %j as %s', (raw, reason) => {
    expect(classifyLink(raw, win)).toMatchObject({ kind: 'refused', reason });
  });
});

describe('classifyLink: executable types', () => {
  it.each([
    'msc',
    'diagcab',
    'application',
    'appref-ms',
    'scf',
    'inf',
    'sct',
    'wsc',
    'xbap',
    'website',
    'gadget',
    'ins',
    'mof',
    'osax',
    'flatpakref',
    'flatpakrepo',
    'xll',
    'rdp',
    'theme',
    'themepack',
    'searchconnector-ms',
    'wsb',
    'mde',
    'adp',
    'ps1xml',
    'psc1',
    'hlp',
    'mobileconfig',
    'cab',
    'msu',
    'pyw',
    'ws',
    'mht',
    'cer',
    'kext',
    'bundle',
    'docm',
    'dotm',
    'xlsm',
    'xltm',
    'xlam',
    'pptm',
    'potm',
    'ppam',
    'ppsm',
    'sldm',
    'doc',
    'xls',
    'ppt',
    'dot',
    'xlt',
    'pot',
    'xla',
    'xlsb',
    'one',
    'onepkg',
    'iqy',
    'slk',
    'plugin',
    'saver',
    'wdgt',
    'appex',
    'xpc',
    'qlgenerator',
  ])('only reveals a .%s file', (ext) => {
    expect(classifyLink(`file:///tmp/a.${ext}`, ctx())).toMatchObject({
      kind: 'outside-file',
      open: 'reveal',
    });
    expect(sanitizeLinkSettings({ alwaysOpenFileTypes: [ext] }).alwaysOpenFileTypes).toEqual([]);
  });

  it.each(['html', 'svg', 'docx', 'xlsx'])('asks before a .%s file', (ext) => {
    expect(classifyLink(`file:///tmp/a.${ext}`, ctx())).toMatchObject({ open: 'ask' });
  });

  it('only reveals a folder that names a shell CLSID', () => {
    const raw = 'file:///C:/tmp/x.%7B20D04FE0-3AEA-1069-A2D8-08002B30309D%7D';
    expect(classifyLink(raw, ctx({ platform: 'win32', roots: ['C:\\proj'] }))).toMatchObject({
      kind: 'outside-file',
      open: 'reveal',
    });
  });
});

describe('validateUserScheme', () => {
  it.each([
    ['foo', 'foo'],
    ['  Foo-Bar+1.x: ', 'foo-bar+1.x'],
    ['foo://', 'foo'],
  ])('accepts %j as %j', (input, scheme) => {
    expect(validateUserScheme(input, NO_LINK_SETTINGS)).toEqual({ ok: true, scheme });
  });

  it.each<[string, string]>([
    ['', 'invalid'],
    ['f', 'invalid'],
    ['1abc', 'invalid'],
    ['a b', 'invalid'],
    ['x'.repeat(33), 'invalid'],
    ['ms-msdt', 'denied'],
    ['MS-Whatever', 'denied'],
    ['javascript', 'denied'],
    ['https', 'web'],
    ['mailto', 'web'],
    ['file', 'file'],
    ['slack', 'builtin'],
    ['vscode', 'builtin'],
  ])('refuses %j as %s', (input, why) => {
    expect(validateUserScheme(input, NO_LINK_SETTINGS)).toEqual({ ok: false, why });
  });

  it('refuses a scheme once the list is full', () => {
    const schemes = Array.from({ length: 200 }, (_, i) => `s${i}x`);
    expect(validateUserScheme('foo', { ...NO_LINK_SETTINGS, schemes })).toEqual({
      ok: false,
      why: 'full',
    });
    expect(validateUserScheme('foo', { ...NO_LINK_SETTINGS, schemes: schemes.slice(1) })).toEqual({
      ok: true,
      scheme: 'foo',
    });
  });

  it('refuses a scheme already added', () => {
    expect(validateUserScheme('FOO', { ...NO_LINK_SETTINGS, schemes: ['foo'] })).toEqual({
      ok: false,
      why: 'duplicate',
    });
  });
});

describe('sanitizeLinkSettings', () => {
  it.each([undefined, null, 'x', 42, []])('turns %j into empty settings', (raw) => {
    expect(sanitizeLinkSettings(raw)).toEqual(NO_LINK_SETTINGS);
  });

  it('keeps only schemes the user could have added', () => {
    const raw = { schemes: ['Foo:', 'foo', 7, 'ms-msdt', 'https', 'file', 'slack', 'x', 'bar'] };
    expect(sanitizeLinkSettings(raw).schemes).toEqual(['foo', 'bar']);
  });

  it('remembers only built-in or added schemes', () => {
    const raw = {
      schemes: ['foo'],
      alwaysOpenSchemes: ['SLACK', 'foo', 'bar', 'javascript', 'https'],
    };
    expect(sanitizeLinkSettings(raw).alwaysOpenSchemes).toEqual(['slack', 'foo']);
  });

  it('remembers only plain, non-executable file types', () => {
    const raw = {
      alwaysOpenFileTypes: [
        '.PDF',
        'pdf',
        'exe',
        'Command',
        'a.b',
        '',
        'x'.repeat(17),
        null,
        'png',
      ],
    };
    expect(sanitizeLinkSettings(raw).alwaysOpenFileTypes).toEqual(['pdf', 'png']);
  });

  it('reads only its own fields', () => {
    expect(sanitizeLinkSettings(Object.create({ schemes: ['foo'] }))).toEqual(NO_LINK_SETTINGS);
  });

  it('drops a field that is not a list', () => {
    expect(sanitizeLinkSettings({ schemes: 'foo', alwaysOpenSchemes: { 0: 'slack' } })).toEqual(
      NO_LINK_SETTINGS,
    );
  });

  it('caps each list at 200', () => {
    const many = Array.from({ length: 300 }, (_, i) => `s${i}x`);
    expect(sanitizeLinkSettings({ schemes: many }).schemes).toHaveLength(200);
  });

  describe('a list of five million entries, made only as they are read', () => {
    let reads = 0;
    const lazyList = (entry: (i: string) => string) =>
      new Proxy(new Array<string>(5_000_000), {
        // Every index is present, so `slice` reads it rather than skip a hole.
        has: (target, key) => (typeof key === 'string' && /^\d+$/.test(key)) || key in target,
        get: (target, key, receiver) => {
          if (typeof key === 'string' && /^\d+$/.test(key)) return (reads++, entry(key));
          return Reflect.get(target, key, receiver);
        },
      });
    const typesOf = (list: string[]) =>
      sanitizeLinkSettings({ alwaysOpenFileTypes: list }).alwaysOpenFileTypes;

    it('keeps 200 and reads at most 800, so a push of millions cannot stall main', () => {
      reads = 0;
      expect(typesOf(lazyList((i) => `t${i}`))).toHaveLength(200);
      expect(reads).toBeLessThanOrEqual(800);
    });

    it('reads at most 800 even when duplicates never reach the cap', () => {
      reads = 0;
      expect(typesOf(lazyList(() => 'pdf'))).toEqual(['pdf']);
      expect(reads).toBeLessThanOrEqual(800);
    });
  });

  it('round-trips clean settings', () => {
    const clean: LinkSettings = {
      schemes: ['foo'],
      alwaysOpenSchemes: ['slack', 'foo'],
      alwaysOpenFileTypes: ['pdf'],
    };
    expect(sanitizeLinkSettings(JSON.parse(JSON.stringify(clean)))).toEqual(clean);
  });
});

describe('settings mutators', () => {
  it('adds a valid scheme once, lowercased', () => {
    const s = addScheme(addScheme(NO_LINK_SETTINGS, 'Foo'), 'foo');
    expect(s.schemes).toEqual(['foo']);
  });

  it('never adds a denied or built-in scheme', () => {
    expect(addScheme(addScheme(NO_LINK_SETTINGS, 'ms-msdt'), 'slack')).toEqual(NO_LINK_SETTINGS);
  });

  it('removing a scheme also forgets it', () => {
    const s = rememberScheme(addScheme(NO_LINK_SETTINGS, 'foo'), 'foo');
    expect(s.alwaysOpenSchemes).toEqual(['foo']);
    expect(removeScheme(s, 'foo')).toEqual(NO_LINK_SETTINGS);
  });

  it('remembers a built-in scheme and forgets it', () => {
    const s = rememberScheme(NO_LINK_SETTINGS, 'slack');
    expect(s.alwaysOpenSchemes).toEqual(['slack']);
    expect(forgetScheme(s, 'slack')).toEqual(NO_LINK_SETTINGS);
  });

  it('never remembers a scheme it would not open', () => {
    expect(rememberScheme(rememberScheme(NO_LINK_SETTINGS, 'foo'), 'javascript')).toEqual(
      NO_LINK_SETTINGS,
    );
  });

  it('remembers a file type and forgets it', () => {
    const s = rememberFileType(NO_LINK_SETTINGS, '.PDF');
    expect(s.alwaysOpenFileTypes).toEqual(['pdf']);
    expect(forgetFileType(s, 'pdf')).toEqual(NO_LINK_SETTINGS);
  });

  it('never remembers an executable type', () => {
    expect(rememberFileType(NO_LINK_SETTINGS, 'exe')).toEqual(NO_LINK_SETTINGS);
  });
});

describe('BUILTIN_APPS', () => {
  it('names the app of every built-in scheme, each scheme under one app', () => {
    const named = BUILTIN_APPS.flatMap(({ app, schemes }) => {
      expect(app.trim(), schemes.join()).not.toBe('');
      return schemes;
    });
    expect(new Set(named).size).toBe(named.length);
    expect([...BUILTIN_APP_SCHEMES].sort()).toEqual([...named].sort());
  });

  it('is frozen through, entries and their schemes', () => {
    expect(Object.isFrozen(BUILTIN_APPS)).toBe(true);
    for (const entry of BUILTIN_APPS) {
      expect(Object.isFrozen(entry), entry.app).toBe(true);
      expect(Object.isFrozen(entry.schemes), entry.app).toBe(true);
    }
  });
});

describe('BUILTIN_APP_SCHEMES', () => {
  it('holds no denied or web scheme', () => {
    for (const scheme of BUILTIN_APP_SCHEMES) {
      expect(validateUserScheme(scheme, NO_LINK_SETTINGS), scheme).toEqual({
        ok: false,
        why: 'builtin',
      });
    }
  });
});

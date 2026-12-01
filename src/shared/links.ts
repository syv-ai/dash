/** Link settings the user controls; main sanitises them again before acting (D167). */
export interface LinkSettings {
  /** Schemes the user added (lowercase, no colon). Open after a confirm. */
  readonly schemes: readonly string[];
  /** Schemes, built-in or added, that open without asking. */
  readonly alwaysOpenSchemes: readonly string[];
  /** Extensions (lowercase, no dot) of files outside the project that open without asking. */
  readonly alwaysOpenFileTypes: readonly string[];
}

export const NO_LINK_SETTINGS: LinkSettings = Object.freeze({
  schemes: Object.freeze([]),
  alwaysOpenSchemes: Object.freeze([]),
  alwaysOpenFileTypes: Object.freeze([]),
});

export interface LinkContext {
  platform: 'darwin' | 'win32' | 'linux';
  settings: LinkSettings;
  /** Folders a file link may open in Dash's editor: the current task's worktree. */
  roots: readonly string[];
  /** `file://<it>/path` is local (OSC 8 from ls, rg). POSIX only. */
  localHost?: string;
  /**
   * Resolves symlinks (nearest existing ancestor for a missing file). Main passes the native resolver
   * (`fs.realpathSync.native`): only it turns a mapped network drive into its UNC path.
   */
  realpath?: (absPath: string) => string;
}

/** The platform a link is classified for, from Node's `process.platform`; any other Unix reads as Linux. */
export function linkPlatform(platform: string): LinkContext['platform'] {
  return platform === 'darwin' || platform === 'win32' ? platform : 'linux';
}

export type LinkVerdict =
  | { kind: 'web'; url: string; scheme: 'http' | 'https' | 'mailto' }
  | { kind: 'app'; url: string; scheme: string; from: 'builtin' | 'user'; ask: boolean }
  | { kind: 'project-file'; root: string; rel: string; line?: number; col?: number }
  | { kind: 'outside-file'; path: string; ext: string; open: 'ask' | 'direct' | 'reveal' }
  | {
      kind: 'refused';
      reason: 'denied' | 'unknown' | 'malformed' | 'remote-file';
      scheme?: string;
    };

type Refused = Extract<LinkVerdict, { kind: 'refused' }>;

/** What main's opener asks the person before it opens a link. */
export type LinkAsk =
  | { kind: 'app'; scheme: string; appName: string; url: string }
  | {
      kind: 'file';
      name: string;
      path: string;
      ext: string;
      action: 'open' | 'reveal';
      /** "Don't ask again" may be offered: `ext` is a type the settings can hold. */
      rememberable: boolean;
    }
  /**
   * The link's shown text isn't where it goes, and nothing else would ask (D184). `name` names the
   * destination (a page's host, a mail's recipient, the app, a file's path); `href` is all of it.
   */
  | {
      kind: 'text';
      text: string;
      destination: 'page' | 'mail' | 'app' | 'file';
      name: string;
      href: string;
    };

/** What main did with a link, or what it needs from the person first (D167). */
export type LinkOutcome =
  | { status: 'opened' }
  /** `path` is relative to the task's worktree. */
  | { status: 'inDash'; taskId: string; path: string; line?: number; col?: number }
  | { status: 'confirm'; ticket: string; ask: LinkAsk }
  | { status: 'noHandler'; scheme: string }
  /** `changed`: a confirmed link no longer leads where the person agreed to go. */
  | { status: 'refused'; reason: Refused['reason'] | 'changed'; scheme?: string };

interface BuiltinApp {
  readonly app: string;
  readonly schemes: readonly string[];
}

/** The apps Dash knows links to, each by the schemes that open it; fixed, not user-editable (D167). */
export const BUILTIN_APPS: readonly BuiltinApp[] = Object.freeze(
  (
    [
      { app: 'VS Code', schemes: ['vscode', 'vscode-insiders'] },
      { app: 'VSCodium', schemes: ['vscodium'] },
      { app: 'Cursor', schemes: ['cursor'] },
      { app: 'Windsurf', schemes: ['windsurf'] },
      { app: 'Zed', schemes: ['zed'] },
      {
        app: 'JetBrains IDEs',
        schemes: [
          'jetbrains',
          'idea',
          'pycharm',
          'webstorm',
          'phpstorm',
          'goland',
          'rubymine',
          'clion',
          'rider',
          'datagrip',
          'fleet',
        ],
      },
      { app: 'Sublime Text', schemes: ['sublime', 'subl'] },
      { app: 'TextMate', schemes: ['txmt'] },
      { app: 'Slack', schemes: ['slack'] },
      { app: 'Teams', schemes: ['msteams'] },
      { app: 'Zoom', schemes: ['zoommtg', 'zoomus'] },
      { app: 'Figma', schemes: ['figma'] },
      { app: 'Linear', schemes: ['linear'] },
      { app: 'Notion', schemes: ['notion'] },
      { app: 'Obsidian', schemes: ['obsidian'] },
      { app: 'GitHub Desktop', schemes: ['x-github-client', 'github-mac', 'github-windows'] },
    ] satisfies BuiltinApp[]
  ).map(({ app, schemes }) => Object.freeze({ app, schemes: Object.freeze(schemes) })),
);

/** App schemes Dash opens after a confirm that names the app (`BUILTIN_APPS`'). */
export const BUILTIN_APP_SCHEMES: readonly string[] = Object.freeze(
  BUILTIN_APPS.flatMap(({ schemes }) => schemes),
);

const BUILTIN = new Set(BUILTIN_APP_SCHEMES);

/*
 * Never opened, never addable (D167). Sources: Chromium's kDeniedSchemes
 * (chrome/browser/external_protocol/external_protocol_handler.cc), CVE-2022-30190 (ms-msdt),
 * Positive Security's "Allow arbitrary URLs, expect arbitrary code execution" (mounts, WinSCP),
 * CVE-2025-3155 (ghelp).
 */
const DENIED_SCHEMES = new Set([
  // Script and inline content.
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
  'wyciwyg',
  // Browser and Electron internals.
  'chrome',
  'chrome-extension',
  'devtools',
  'electron',
  'command',
  // Windows, beside the whole `ms-` prefix.
  'search-ms',
  'search',
  'shell',
  'hcp',
  'ldap',
  'ie.http',
  'vnd.ms.radio',
  // macOS.
  'help',
  'x-man-page',
  'applescript',
  'shortcuts',
  'workflow',
  'itms-services',
  'disk',
  'disks',
  // Linux (Yelp).
  'ghelp',
  // Remote mounts and logins.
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
  'winscp-sftp',
  'winscp-ftp',
  'ssh',
  'telnet',
  'rlogin',
  'vnc',
  'rdp',
  'nntp',
  // Launchers.
  'steam',
  'jnlp',
  'jnlps',
]);

const isDenied = (scheme: string): boolean =>
  scheme.startsWith('ms-') || DENIED_SCHEMES.has(scheme);

const WEB_SCHEMES = new Set(['http', 'https', 'mailto']);

/**
 * Files the OS would run, install or mount rather than show: revealed in the file manager only, never
 * remembered (D167). Windows: Outlook's blocked attachments (support.microsoft.com, "Blocked attachments
 * in Outlook"), plus types since abused through links.
 */
const EXECUTABLE_EXTENSIONS = new Set(
  [
    // Outlook's blocked attachments.
    'ade adp apk app appcontent-ms application appref-ms appx asp aspx asx bas bat bgi cab cdxml cer',
    'chm cmd cnt com cpl crt csh der diagcab exe fxp gadget grp hlp hpj hta htc img inf ins iso isp',
    'its jar jnlp js jse ksh library-ms lnk mad maf mag mam maq mar mas mat mau mav maw mcf mda mdb',
    'mde mdt mdw mdz msc mht mhtml msh msh1 msh2 mshxml msh1xml msh2xml msi msp mst msu ops osd pcd',
    'pif pl plg prf prg printerexport ps1 ps1xml ps2 ps2xml psc1 psc2 psd1 psdm1 pssc pst py pyc pyo',
    'pyw pyz pyzw reg scf scr sct search-ms settingcontent-ms shb shs theme tmp udl url vb vbe vbp',
    'vbs vhd vhdx vsmacros vsw webpnp website ws wsb wsc wsf wsh xbap xll xnk',
    // Windows, beyond that list.
    'appinstaller msix psm1 mof rdp themepack searchconnector-ms',
    // macOS.
    'command tool terminal workflow action scpt scptd applescript pkg mpkg dmg prefpane webloc',
    'inetloc fileloc osax kext mobileconfig bundle',
    // Types that carry code (macros, plugins): remembering one must not skip the confirm, so they
    // are shown rather than opened.
    'docm dotm xlsm xltm xlam pptm potm ppam ppsm sldm doc xls ppt dot xlt pot xla xlsb one onepkg',
    'iqy slk plugin saver wdgt appex xpc qlgenerator',
    // Linux.
    'desktop appimage run flatpakref flatpakrepo snap deb rpm',
    // Scripts.
    'sh bash zsh fish rb',
  ]
    .join(' ')
    .split(' '),
);

/** `<scheme>://file/<abs>[:line[:col]]` */
const FILE_PATH_EDITORS = new Set([
  'vscode',
  'vscode-insiders',
  'vscodium',
  'cursor',
  'windsurf',
  'zed',
]);
/** `<scheme>://open?file=<abs>&line=N&column=M` */
const FILE_PARAM_EDITORS = new Set([
  'idea',
  'pycharm',
  'webstorm',
  'phpstorm',
  'goland',
  'rubymine',
  'clion',
  'rider',
]);
/** `<scheme>://open?url=file://…&line=N&column=M` */
const FILE_URL_EDITORS = new Set(['txmt', 'subl']);

/** The longest link Dash classifies, as given and as parsed; a longer one is malformed. */
export const MAX_URL_LENGTH = 8192;
const MAX_LIST_LENGTH = 200;
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]{1,31}$/;
const FILE_TYPE_PATTERN = /^[a-z0-9]{1,16}$/;
/**
 * Windows hands an app link to its handler on a command line; these could split or inject arguments,
 * and a trailing backslash would escape the closing quote of `"%1"`.
 */
const HANDLER_ARGUMENT_UNSAFE = /[\s"'`<>|^\p{Cc}]|\\$/u;

const MALFORMED: Refused = { kind: 'refused', reason: 'malformed' };
const REMOTE_FILE: Refused = { kind: 'refused', reason: 'remote-file' };
const denied = (scheme: string): Refused => ({ kind: 'refused', reason: 'denied', scheme });

/** RFC 6068 header names a mailto may carry; anything else (`attach`, client-specific extras) is refused. */
const MAILTO_HEADERS = new Set(['to', 'cc', 'bcc', 'subject', 'body', 'in-reply-to']);
const MAILTO_ADDRESS_HEADERS = new Set(['to', 'cc', 'bcc']);
/** A decoded address that could smuggle a header past a client's own parser. */
const MAILTO_ADDRESS_UNSAFE = /[&?;#\p{Cc}]/u;

/** Decides what a link may do; main acts only on its own call, the renderer uses it for hints (D167). */
export function classifyLink(raw: unknown, ctx: LinkContext): LinkVerdict {
  const url = parseUrl(raw);
  if (!url) return MALFORMED;
  const scheme = url.protocol.slice(0, -1);
  // A one-letter scheme is a Windows drive (`C:\x`), not a link.
  if (scheme.length === 1) return MALFORMED;
  if (isDenied(scheme)) return denied(scheme);
  if (scheme === 'http' || scheme === 'https') return { kind: 'web', url: url.href, scheme };
  if (scheme === 'mailto') return classifyMailto(url);
  if (scheme === 'file') {
    const target = fileUrlTarget(url);
    return 'kind' in target ? target : (classifyFile(target, ctx) ?? MALFORMED);
  }
  const target = editorFileTarget(url, scheme);
  if (target) {
    const verdict = 'kind' in target ? target : classifyFile(target, ctx);
    // A file outside the project, or a path Dash can't place, is the editor's to open.
    if (verdict && verdict.kind !== 'outside-file') return verdict;
  }
  return classifyApp(url, scheme, ctx.settings);
}

function parseUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > MAX_URL_LENGTH || raw.trim() === '') return null;
  try {
    const url = new URL(raw);
    // Percent-encoding grows a link (é is %C3%A9); a confirm shows the parsed href whole.
    return url.href.length > MAX_URL_LENGTH ? null : url;
  } catch {
    return null;
  }
}

function classifyMailto(url: URL): LinkVerdict {
  // An apostrophe is common in a valid address or subject; `%27` means the same to every mail client.
  const href = url.href.replace(/'/g, '%27');
  if (href.length > MAX_URL_LENGTH || HANDLER_ARGUMENT_UNSAFE.test(href)) return MALFORMED;
  // A client may still read a header hidden in an address (`a@b&attach=`, a CR/LF), a header value
  // or a fragment; only the body may hold line breaks.
  const address = decodeOnce(url.pathname);
  if (address === null || MAILTO_ADDRESS_UNSAFE.test(address) || href.includes('#'))
    return denied('mailto');
  for (const [key, value] of url.searchParams) {
    const name = key.toLowerCase();
    if (!/^[a-z-]+$/i.test(key) || !MAILTO_HEADERS.has(name)) return denied('mailto');
    if (name !== 'body' && /\p{Cc}/u.test(value)) return denied('mailto');
    if (MAILTO_ADDRESS_HEADERS.has(name) && MAILTO_ADDRESS_UNSAFE.test(value))
      return denied('mailto');
  }
  return { kind: 'web', url: href, scheme: 'mailto' };
}

function classifyApp(url: URL, scheme: string, settings: LinkSettings): LinkVerdict {
  const from = BUILTIN.has(scheme) ? 'builtin' : settings.schemes.includes(scheme) ? 'user' : null;
  if (!from) return { kind: 'refused', reason: 'unknown', scheme };
  if (HANDLER_ARGUMENT_UNSAFE.test(url.href)) return MALFORMED;
  return {
    kind: 'app',
    url: url.href,
    scheme,
    from,
    ask: !settings.alwaysOpenSchemes.includes(scheme),
  };
}

interface Position {
  line?: number;
  col?: number;
}

/** A file link's decoded path, before it is checked against the platform and the roots. */
interface FileTarget extends Position {
  host: string;
  path: string;
}

/** The file an editor link names, a refusal, or null when it is not a file link. */
function editorFileTarget(url: URL, scheme: string): FileTarget | Refused | null {
  const authority = url.host.toLowerCase();
  if (FILE_PATH_EDITORS.has(scheme)) {
    if (authority !== 'file') return null;
    const path = decodeOnce(url.pathname);
    return path === null ? MALFORMED : { host: '', ...splitPositionSuffix(path) };
  }
  const byParam = FILE_PARAM_EDITORS.has(scheme);
  if (authority !== 'open' || !(byParam || FILE_URL_EDITORS.has(scheme))) return null;
  const params = url.searchParams;
  // Java's equalsIgnoreCase reads `fİle` as `file`; a key Dash would read differently is refused.
  if ([...params.keys()].some((key) => /[^\x20-\x7e]/.test(key))) return MALFORMED;
  // URLSearchParams has already percent-decoded each value once.
  const files = paramValues(params, 'file');
  const urls = paramValues(params, 'url');
  // Which of two values the editor reads is its own business; the one checked here might not be it.
  if (files.length > 1 || urls.length > 1) return MALFORMED;
  const position = {
    line: positiveInt(params.get('line')),
    col: positiveInt(params.get('column')),
  };
  const withPosition = (target: FileTarget | Refused): FileTarget | Refused =>
    'kind' in target ? target : { ...target, ...position };
  if (byParam) {
    const path = files[0];
    if (path === undefined) return null;
    if (path.includes('\0')) return MALFORMED;
    // A one-letter scheme is a drive (`C:\x`); a longer one makes the value a link, not a path.
    const asUrl = parseUrl(path);
    if (asUrl && asUrl.protocol.length > 2)
      return asUrl.protocol === 'file:' ? withPosition(fileUrlTarget(asUrl)) : MALFORMED;
    return { host: '', path, ...position };
  }
  const innerRaw = urls[0];
  if (innerRaw === undefined) return null;
  const inner = parseUrl(innerRaw);
  if (!inner) return MALFORMED;
  if (inner.protocol !== 'file:') {
    const innerScheme = inner.protocol.slice(0, -1);
    return isDenied(innerScheme) ? denied(innerScheme) : MALFORMED;
  }
  return withPosition(fileUrlTarget(inner));
}

/** Every value of `name`, matched in any case, as an editor may. */
function paramValues(params: URLSearchParams, name: string): string[] {
  return [...params].filter(([key]) => key.toLowerCase() === name).map(([, value]) => value);
}

function fileUrlTarget(url: URL): FileTarget | Refused {
  const decoded = decodeOnce(url.pathname);
  if (decoded === null) return MALFORMED;
  const { path, ...suffix } = splitPositionSuffix(decoded);
  return { host: url.hostname, path, ...(positionFromHash(url.hash) ?? suffix) };
}

function decodeOnce(encoded: string): string | null {
  try {
    const decoded = decodeURIComponent(encoded);
    return decoded.includes('\0') ? null : decoded;
  } catch {
    return null;
  }
}

function positiveInt(value: string | null | undefined): number | undefined {
  if (!value || !/^\d{1,9}$/.test(value)) return undefined;
  const n = Number(value);
  return n > 0 ? n : undefined;
}

/** `#L10`, `#L10C5`, `#10`, and VS Code's `#L10,5` */
function positionFromHash(hash: string): Position | null {
  const m = /^#L?(\d+)(?:[C,](\d+))?$/i.exec(hash);
  return m ? { line: positiveInt(m[1]), col: positiveInt(m[2]) } : null;
}

/** `/a.ts:10` or `/a.ts:10:5` */
function splitPositionSuffix(path: string): Position & { path: string } {
  const m = /:(\d+)(?::(\d+))?$/.exec(path);
  if (!m) return { path };
  return { path: path.slice(0, m.index), line: positiveInt(m[1]), col: positiveInt(m[2]) };
}

/** The verdict on a file path, or null when it is not an absolute path on this platform. */
function classifyFile(target: FileTarget, ctx: LinkContext): LinkVerdict | null {
  const win = ctx.platform === 'win32';
  if (target.host && (win || target.host.toLowerCase() !== ctx.localHost?.toLowerCase()))
    return REMOTE_FILE;
  // An editor may trim whitespace among a path's leading slashes, leaving `\\server\share`.
  const lead = /^[\s\p{Cc}\\/]*/u.exec(target.path)![0];
  const nonLocal = refuseNonLocal(
    lead.replace(/[\s\p{Cc}]/gu, '') + target.path.slice(lead.length),
  );
  if (nonLocal) return nonLocal;
  const file = parseAbsolute(target.path, win);
  if (!file) return null;
  if (win && file.segments.some(isUnsafeWindowsName)) return MALFORMED;
  const real = resolveReal(file, ctx);
  if (real && 'kind' in real) return real;
  if (!real) {
    // Dash can't tell what it would open, so it only shows it.
    return outsideFile(file, win, 'reveal');
  }
  for (const root of ctx.roots) {
    const rel = relativeInside(file, real, root, ctx);
    if (rel !== null)
      return { kind: 'project-file', root, rel, line: target.line, col: target.col };
  }
  // An outside file is judged, opened and named by what it really is (D167).
  return outsideFile(real, win, openChoice(real, ctx.settings));
}

/**
 * A share (`//server/share`, `\\server\share`, `\\?\UNC\…`, `\??\UNC\…`) is remote. `\\?\C:\x`,
 * `\\.\pipe\x` and the NT object path `\??\C:\x` are Windows device-namespace paths: local, but no file
 * link has a reason to name one, so malformed. The leading slash a file URL adds is allowed.
 */
function refuseNonLocal(path: string): Refused | null {
  const nt = /^\/?[\\/]\?\?[\\/](UNC[\\/])?/i.exec(path);
  if (nt) return nt[1] ? REMOTE_FILE : MALFORMED;
  const m = /^\/?[\\/]{2}(?:([?.])[\\/](UNC[\\/])?)?/i.exec(path);
  if (!m) return null;
  return m[1] && !m[2] ? MALFORMED : REMOTE_FILE;
}

/** `a.pdf:x.exe` names an NTFS alternate data stream; `CON`, `NUL`, `COM1`… name a device whatever the extension. */
function isUnsafeWindowsName(segment: string): boolean {
  return (
    segment.includes(':') ||
    /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)/i.test(segment)
  );
}

/** An absolute path with `.` and `..` resolved; `drive` is `C:` on Windows, empty on POSIX. */
interface AbsPath {
  drive: string;
  segments: string[];
}

function parseAbsolute(path: string, win: boolean): AbsPath | null {
  let drive = '';
  let rest = path;
  if (win) {
    // `/C:/x` from a file URL, `C:\x` from a JetBrains link; `C|` is the old file-URL spelling.
    const m = /^\/?([a-z])[:|](?=[\\/]|$)/i.exec(path);
    if (!m) return null;
    drive = `${m[1]!.toUpperCase()}:`;
    rest = path.slice(m[0].length);
  } else if (!path.startsWith('/')) {
    return null;
  }
  const segments: string[] = [];
  for (const segment of rest.split(win ? /[\\/]/ : '/')) {
    if (segment === '..') segments.pop();
    else if (segment !== '' && segment !== '.') segments.push(segment);
  }
  return { drive, segments };
}

function formatPath({ drive, segments }: AbsPath, win: boolean): string {
  return win ? `${drive}\\${segments.join('\\')}` : `/${segments.join('/')}`;
}

/**
 * The real path through `ctx.realpath`, the path itself without one, a refusal when it resolves to a
 * share or device, or null when it can't be resolved (fails closed).
 */
function resolveReal(path: AbsPath, ctx: LinkContext): AbsPath | Refused | null {
  if (!ctx.realpath) return path;
  const win = ctx.platform === 'win32';
  let resolved: string;
  try {
    resolved = ctx.realpath(formatPath(path, win));
  } catch {
    return null;
  }
  const refused = refuseNonLocal(resolved);
  if (refused) return refused;
  const real = parseAbsolute(resolved, win);
  return real && win && real.segments.some(isUnsafeWindowsName) ? MALFORMED : real;
}

/** `file`'s path below `root`, or null; strictly inside (the root itself is not a file), by name and by real path. */
function relativeInside(
  file: AbsPath,
  real: AbsPath,
  root: string,
  ctx: LinkContext,
): string | null {
  const win = ctx.platform === 'win32';
  const rootPath = parseAbsolute(root, win);
  if (!rootPath || !isStrictlyInside(file, rootPath, win)) return null;
  const realRoot = resolveReal(rootPath, ctx);
  if (!realRoot || 'kind' in realRoot || !isStrictlyInside(real, realRoot, win)) return null;
  return file.segments.slice(rootPath.segments.length).join(win ? '\\' : '/');
}

function isStrictlyInside(file: AbsPath, root: AbsPath, win: boolean): boolean {
  const same = win
    ? (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
    : (a: string, b: string) => a === b;
  return (
    same(file.drive, root.drive) &&
    file.segments.length > root.segments.length &&
    root.segments.every((segment, i) => same(segment, file.segments[i]!))
  );
}

type OpenChoice = Extract<LinkVerdict, { kind: 'outside-file' }>['open'];

function outsideFile(file: AbsPath, win: boolean, open: OpenChoice): LinkVerdict {
  return { kind: 'outside-file', path: formatPath(file, win), ext: extensionOf(file), open };
}

function openChoice(file: AbsPath, settings: LinkSettings): OpenChoice {
  const ext = extensionOf(file);
  // `x.{CLSID}` makes Explorer treat a folder as a shell object (Control Panel, a handler).
  const shellFolder = file.segments.some((s) => /\.\{[0-9a-f-]+\}$/i.test(s));
  if (shellFolder || !ext || EXECUTABLE_EXTENSIONS.has(ext)) return 'reveal';
  return settings.alwaysOpenFileTypes.includes(ext) ? 'direct' : 'ask';
}

/** Lowercased last extension; none for a dotfile or a name ending in a dot or space, which Windows strips. */
function extensionOf(file: AbsPath): string {
  const name = file.segments.at(-1) ?? '';
  if (/[. ]$/.test(name)) return '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function normaliseScheme(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/:(\/\/)?$/, '');
}

function normaliseFileType(input: string): string {
  return input.trim().toLowerCase().replace(/^\./, '');
}

/** Whether `input` may be added to the user's schemes, and the scheme it names. */
export function validateUserScheme(
  input: string,
  s: LinkSettings,
):
  | { ok: true; scheme: string }
  | { ok: false; why: 'invalid' | 'denied' | 'builtin' | 'file' | 'web' | 'duplicate' | 'full' } {
  const scheme = normaliseScheme(input);
  if (!SCHEME_PATTERN.test(scheme)) return { ok: false, why: 'invalid' };
  if (isDenied(scheme)) return { ok: false, why: 'denied' };
  if (WEB_SCHEMES.has(scheme)) return { ok: false, why: 'web' };
  if (scheme === 'file') return { ok: false, why: 'file' };
  if (BUILTIN.has(scheme)) return { ok: false, why: 'builtin' };
  if (s.schemes.includes(scheme)) return { ok: false, why: 'duplicate' };
  if (s.schemes.length >= MAX_LIST_LENGTH) return { ok: false, why: 'full' };
  return { ok: true, scheme };
}

/** Settings from storage or the renderer, cut to what Dash would itself have saved. */
export function sanitizeLinkSettings(raw: unknown): LinkSettings {
  const isObject = typeof raw === 'object' && raw !== null && !Array.isArray(raw);
  // Own fields only: a prototype's `schemes` is not something Dash saved.
  const field = (key: keyof LinkSettings): unknown =>
    isObject && Object.prototype.hasOwnProperty.call(raw, key)
      ? (raw as Record<string, unknown>)[key]
      : undefined;
  const schemes = cleanList(field('schemes'), (s) => {
    const result = validateUserScheme(s, NO_LINK_SETTINGS);
    return result.ok ? result.scheme : null;
  });
  const alwaysOpenSchemes = cleanList(field('alwaysOpenSchemes'), (s) => {
    const scheme = normaliseScheme(s);
    return BUILTIN.has(scheme) || schemes.includes(scheme) ? scheme : null;
  });
  const alwaysOpenFileTypes = cleanList(field('alwaysOpenFileTypes'), (s) => {
    const ext = normaliseFileType(s);
    return isRememberableFileType(ext) ? ext : null;
  });
  return { schemes, alwaysOpenSchemes, alwaysOpenFileTypes };
}

function cleanList(value: unknown, clean: (s: string) => string | null): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  // The store sanitises every write, so only a hostile renderer sends more; this bounds main's work.
  for (const item of value.slice(0, 4 * MAX_LIST_LENGTH)) {
    if (out.size === MAX_LIST_LENGTH) break;
    const cleaned = typeof item === 'string' ? clean(item) : null;
    if (cleaned !== null) out.add(cleaned);
  }
  return [...out];
}

/** Adds a user scheme; a scheme `validateUserScheme` refuses leaves the settings as they were. */
export function addScheme(s: LinkSettings, scheme: string): LinkSettings {
  return sanitizeLinkSettings({ ...s, schemes: [...s.schemes, scheme] });
}

/** Removes a user scheme, and with it any "open without asking" for it. */
export function removeScheme(s: LinkSettings, scheme: string): LinkSettings {
  const gone = normaliseScheme(scheme);
  if (!s.schemes.includes(gone)) return s;
  return {
    ...s,
    schemes: s.schemes.filter((x) => x !== gone),
    alwaysOpenSchemes: s.alwaysOpenSchemes.filter((x) => x !== gone),
  };
}

/** Opens a built-in or added scheme without asking from now on. */
export function rememberScheme(s: LinkSettings, scheme: string): LinkSettings {
  return sanitizeLinkSettings({ ...s, alwaysOpenSchemes: [...s.alwaysOpenSchemes, scheme] });
}

/** Asks again before opening a scheme. */
export function forgetScheme(s: LinkSettings, scheme: string): LinkSettings {
  const gone = normaliseScheme(scheme);
  return { ...s, alwaysOpenSchemes: s.alwaysOpenSchemes.filter((x) => x !== gone) };
}

/** Whether files of type `ext` (lowercase, no dot) may open without asking: never an executable type. */
export function isRememberableFileType(ext: string): boolean {
  return FILE_TYPE_PATTERN.test(ext) && !EXECUTABLE_EXTENSIONS.has(ext);
}

/** Opens files of this type outside the project without asking; executable types are never remembered. */
export function rememberFileType(s: LinkSettings, ext: string): LinkSettings {
  return sanitizeLinkSettings({ ...s, alwaysOpenFileTypes: [...s.alwaysOpenFileTypes, ext] });
}

/** Asks again before opening files of this type. */
export function forgetFileType(s: LinkSettings, ext: string): LinkSettings {
  const gone = normaliseFileType(ext);
  return { ...s, alwaysOpenFileTypes: s.alwaysOpenFileTypes.filter((x) => x !== gone) };
}

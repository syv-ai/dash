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
  /** Resolves symlinks (nearest existing ancestor for a missing file). Main passes it. */
  realpath?: (absPath: string) => string;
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

/** App schemes Dash opens after a confirm that names the app; fixed, not user-editable (D167). */
export const BUILTIN_APP_SCHEMES: readonly string[] = Object.freeze([
  'vscode',
  'vscode-insiders',
  'vscodium',
  'cursor',
  'windsurf',
  'zed',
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
  'sublime',
  'subl',
  'txmt',
  'slack',
  'msteams',
  'zoommtg',
  'zoomus',
  'figma',
  'linear',
  'notion',
  'obsidian',
  'x-github-client',
  'github-mac',
  'github-windows',
]);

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

/** Files the OS would run rather than show: revealed in the file manager only, never remembered (D167). */
const EXECUTABLE_EXTENSIONS = new Set([
  'app',
  'command',
  'tool',
  'terminal',
  'workflow',
  'action',
  'scpt',
  'scptd',
  'applescript',
  'pkg',
  'mpkg',
  'dmg',
  'prefpane',
  'webloc',
  'inetloc',
  'fileloc',
  'exe',
  'com',
  'scr',
  'pif',
  'bat',
  'cmd',
  'ps1',
  'psm1',
  'vbs',
  'vbe',
  'js',
  'jse',
  'wsf',
  'wsh',
  'hta',
  'msi',
  'msp',
  'msix',
  'appx',
  'appinstaller',
  'lnk',
  'url',
  'cpl',
  'reg',
  'jar',
  'jnlp',
  'chm',
  'settingcontent-ms',
  'library-ms',
  'search-ms',
  'iso',
  'img',
  'vhd',
  'vhdx',
  'desktop',
  'appimage',
  'run',
  'sh',
  'bash',
  'zsh',
  'fish',
  'py',
  'rb',
  'pl',
  'deb',
  'rpm',
]);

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

const MAX_URL_LENGTH = 8192;
const MAX_LIST_LENGTH = 200;
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]{1,31}$/;
const FILE_TYPE_PATTERN = /^[a-z0-9]{1,16}$/;
/** Windows hands an app link to its handler on a command line; these could split or inject arguments. */
const HANDLER_ARGUMENT_UNSAFE = /[\s"'`<>|^\p{Cc}]/u;

const MALFORMED: Refused = { kind: 'refused', reason: 'malformed' };
const REMOTE_FILE: Refused = { kind: 'refused', reason: 'remote-file' };

/** Decides what a link may do; main acts only on its own call, the renderer uses it for hints (D167). */
export function classifyLink(raw: unknown, ctx: LinkContext): LinkVerdict {
  const url = parseUrl(raw);
  if (!url) return MALFORMED;
  const scheme = url.protocol.slice(0, -1);
  // A one-letter scheme is a Windows drive (`C:\x`), not a link.
  if (scheme.length === 1) return MALFORMED;
  if (isDenied(scheme)) return { kind: 'refused', reason: 'denied', scheme };
  if (scheme === 'http' || scheme === 'https') return { kind: 'web', url: url.href, scheme };
  if (scheme === 'mailto') {
    return attachesFile(url)
      ? { kind: 'refused', reason: 'denied', scheme }
      : { kind: 'web', url: url.href, scheme };
  }
  const target = fileTarget(url, scheme);
  if (target) {
    const verdict = 'kind' in target ? target : classifyFile(target, ctx);
    // An editor link to a file outside the project is the editor's to open.
    if (scheme === 'file' || verdict.kind !== 'outside-file') return verdict;
  }
  return classifyApp(url, scheme, ctx.settings);
}

function parseUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > MAX_URL_LENGTH || raw.trim() === '') return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function attachesFile(url: URL): boolean {
  return [...url.searchParams.keys()].some((key) => /^attach(ment)?$/i.test(key));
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

// ---- File links ----

interface Position {
  line?: number;
  col?: number;
}

/** A file link's decoded path, before it is checked against the platform and the roots. */
interface FileTarget extends Position {
  host: string;
  path: string;
}

/** The file a link names, a refusal, or null when the link is not a file link. */
function fileTarget(url: URL, scheme: string): FileTarget | Refused | null {
  if (scheme === 'file') return fileUrlTarget(url);
  if (FILE_PATH_EDITORS.has(scheme)) {
    if (url.host !== 'file') return null;
    const path = decodeOnce(url.pathname);
    return path === null ? MALFORMED : { host: '', ...splitPositionSuffix(path) };
  }
  if (url.host !== 'open') return null;
  const params = url.searchParams;
  const position = {
    line: positiveInt(params.get('line')),
    col: positiveInt(params.get('column')),
  };
  if (FILE_PARAM_EDITORS.has(scheme)) {
    // URLSearchParams has already percent-decoded the value once.
    const path = params.get('file');
    if (path === null) return null;
    return path.includes('\0') ? MALFORMED : { host: '', path, ...position };
  }
  if (FILE_URL_EDITORS.has(scheme)) {
    const inner = parseUrl(params.get('url'));
    if (inner?.protocol !== 'file:') return null;
    const target = fileUrlTarget(inner);
    return 'kind' in target ? target : { ...target, ...position };
  }
  return null;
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

/** `#L10`, `#L10C5`, `#10` */
function positionFromHash(hash: string): Position | null {
  const m = /^#L?(\d+)(?:C(\d+))?$/i.exec(hash);
  return m ? { line: positiveInt(m[1]), col: positiveInt(m[2]) } : null;
}

/** `/a.ts:10` or `/a.ts:10:5` */
function splitPositionSuffix(path: string): Position & { path: string } {
  const m = /:(\d+)(?::(\d+))?$/.exec(path);
  if (!m) return { path };
  return { path: path.slice(0, m.index), line: positiveInt(m[1]), col: positiveInt(m[2]) };
}

function classifyFile(target: FileTarget, ctx: LinkContext): LinkVerdict {
  const win = ctx.platform === 'win32';
  if (target.host && (win || target.host.toLowerCase() !== ctx.localHost?.toLowerCase()))
    return REMOTE_FILE;
  // `//server/share` or `\\server\share`, with or without the leading slash a file URL adds.
  if (/^\/?[\\/]{2}/.test(target.path)) return REMOTE_FILE;
  const file = parseAbsolute(target.path, win);
  if (!file) return MALFORMED;
  for (const root of ctx.roots) {
    const rel = relativeInside(file, root, ctx);
    if (rel !== null)
      return { kind: 'project-file', root, rel, line: target.line, col: target.col };
  }
  return outsideFile(file, win, ctx.settings);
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
  // A colon past the drive names an NTFS alternate data stream (`a.pdf:x.exe`).
  if (win && segments.some((s) => s.includes(':'))) return null;
  return { drive, segments };
}

function formatPath({ drive, segments }: AbsPath, win: boolean): string {
  return win ? `${drive}\\${segments.join('\\')}` : `/${segments.join('/')}`;
}

/** `file`'s path below `root`, or null; strictly inside (the root itself is not a file), by name and by real path. */
function relativeInside(file: AbsPath, root: string, ctx: LinkContext): string | null {
  const win = ctx.platform === 'win32';
  const rootPath = parseAbsolute(root, win);
  if (!rootPath || !isStrictlyInside(file, rootPath, win)) return null;
  if (ctx.realpath) {
    const realFile = parseAbsolute(ctx.realpath(formatPath(file, win)), win);
    const realRoot = parseAbsolute(ctx.realpath(formatPath(rootPath, win)), win);
    if (!realFile || !realRoot || !isStrictlyInside(realFile, realRoot, win)) return null;
  }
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

function outsideFile(file: AbsPath, win: boolean, settings: LinkSettings): LinkVerdict {
  const path = formatPath(file, win);
  const ext = extensionOf(file.segments.at(-1) ?? '');
  const open =
    !ext || EXECUTABLE_EXTENSIONS.has(ext)
      ? 'reveal'
      : settings.alwaysOpenFileTypes.includes(ext)
        ? 'direct'
        : 'ask';
  return { kind: 'outside-file', path, ext, open };
}

/** Lowercased last extension; none for a dotfile or a name ending in a dot or space, which Windows strips. */
function extensionOf(name: string): string {
  if (/[. ]$/.test(name)) return '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

// ---- Settings ----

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
  | { ok: false; why: 'invalid' | 'denied' | 'builtin' | 'web' | 'duplicate' } {
  const scheme = normaliseScheme(input);
  if (!SCHEME_PATTERN.test(scheme)) return { ok: false, why: 'invalid' };
  if (isDenied(scheme)) return { ok: false, why: 'denied' };
  if (WEB_SCHEMES.has(scheme)) return { ok: false, why: 'web' };
  if (scheme === 'file' || BUILTIN.has(scheme)) return { ok: false, why: 'builtin' };
  if (s.schemes.includes(scheme)) return { ok: false, why: 'duplicate' };
  return { ok: true, scheme };
}

/** Settings from storage or the renderer, cut to what Dash would itself have saved. */
export function sanitizeLinkSettings(raw: unknown): LinkSettings {
  const obj: Partial<Record<keyof LinkSettings, unknown>> =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {};
  const schemes = cleanList(obj.schemes, (s) => {
    const result = validateUserScheme(s, NO_LINK_SETTINGS);
    return result.ok ? result.scheme : null;
  });
  const alwaysOpenSchemes = cleanList(obj.alwaysOpenSchemes, (s) => {
    const scheme = normaliseScheme(s);
    return BUILTIN.has(scheme) || schemes.includes(scheme) ? scheme : null;
  });
  const alwaysOpenFileTypes = cleanList(obj.alwaysOpenFileTypes, (s) => {
    const ext = normaliseFileType(s);
    return FILE_TYPE_PATTERN.test(ext) && !EXECUTABLE_EXTENSIONS.has(ext) ? ext : null;
  });
  return { schemes, alwaysOpenSchemes, alwaysOpenFileTypes };
}

function cleanList(value: unknown, clean: (s: string) => string | null): string[] {
  if (!Array.isArray(value)) return [];
  const out = new Set<string>();
  for (const item of value) {
    const cleaned = typeof item === 'string' ? clean(item) : null;
    if (cleaned !== null) out.add(cleaned);
  }
  return [...out].slice(0, MAX_LIST_LENGTH);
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

export function forgetScheme(s: LinkSettings, scheme: string): LinkSettings {
  const gone = normaliseScheme(scheme);
  return { ...s, alwaysOpenSchemes: s.alwaysOpenSchemes.filter((x) => x !== gone) };
}

/** Opens files of this type outside the project without asking; executable types are never remembered. */
export function rememberFileType(s: LinkSettings, ext: string): LinkSettings {
  return sanitizeLinkSettings({ ...s, alwaysOpenFileTypes: [...s.alwaysOpenFileTypes, ext] });
}

export function forgetFileType(s: LinkSettings, ext: string): LinkSettings {
  const gone = normaliseFileType(ext);
  return { ...s, alwaysOpenFileTypes: s.alwaysOpenFileTypes.filter((x) => x !== gone) };
}

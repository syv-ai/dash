import { randomUUID } from 'crypto';
import path from 'path';
import { pathToFileURL } from 'url';
import type { BrowserWindow } from 'electron';
import { caught } from '@shared/caught';
import {
  classifyLink,
  isRememberableFileType,
  NO_LINK_SETTINGS,
  sanitizeLinkSettings,
  type LinkAsk,
  type LinkContext,
  type LinkOutcome,
  type LinkSettings,
  type LinkVerdict,
} from '@shared/links';
import { visibleText } from '@shared/visibleText';
import { IpcError } from './errors';

/** What the opener reaches the OS and the app through; `main.ts` passes Electron's (`linkOpenerDeps`). */
export interface LinkOpenerDeps {
  openExternal(url: string): Promise<void>;
  /** Electron's `shell.openPath`: an error message, empty on success. */
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): void;
  /** Electron's `app.getApplicationNameForProtocol`, unsanitised. */
  appNameForProtocol(protocol: string): string;
  /** Must be the native resolver (only it turns a mapped Windows drive into UNC); the nearest
   *  existing ancestor for a missing file. */
  realpath: (absPath: string) => string;
  platform: LinkContext['platform'];
  localHost: string;
  /** The task's worktree, or undefined for a task Dash doesn't know. */
  taskRoot(taskId: string): string | undefined;
  /** Hands a link from a new window to that window's own link flow (`links:incoming`). */
  forward(win: BrowserWindow, url: string): void;
  now(): number;
}

/** Main's only door from a link to the OS: it classifies every request itself, so a renderer
 *  can't change what opens. */
export interface LinkOpener {
  open(request: LinkRequest): Promise<LinkOutcome>;
  /** Runs what a `confirm` outcome's ticket was issued for, once, if the link still leads there. */
  confirm(args: { ticket: string }): Promise<LinkOutcome>;
  /** A link a page tried to open in a new window. */
  fromWindow(url: string, win: BrowserWindow): void;
  /** Opens a web link and refuses anything else. */
  openWeb(url: string): Promise<void>;
  setSettings(raw: unknown): void;
}

interface LinkRequest {
  url: string;
  taskId?: string;
  /** What the link showed (an OSC 8 link's text), checked against where it goes. */
  text?: string;
}

/** What a link does once allowed; only these reach the OS, never the link as given. */
type Action =
  /** `appName`: the handler shown for an app link; another app claiming the scheme is a change. */
  | { kind: 'external'; url: string; appName?: string }
  | { kind: 'open'; path: string }
  | { kind: 'reveal'; path: string };

/** An action the opener runs with no question: a reveal is always asked about. */
type Unasked = Exclude<Action, { kind: 'reveal' }>;

/** A request's classification: a finished answer, or an action to run, asked about first or not. */
type Plan =
  | { outcome: LinkOutcome }
  | { action: Action; ask: LinkAsk }
  | { action: Unasked; ask?: undefined };

const TICKET_TTL_MS = 2 * 60_000;
const MAX_PENDING_TICKETS = 20;
const MAX_APP_NAME = 60;
/** The whole path is shown; this only bounds a pathological one. */
const MAX_SHOWN_PATH = 1024;
/** How much of a link's text, or a mail's recipient, a question shows. */
const MAX_SHOWN_TEXT = 200;
/** The schemes whose link a text may name without its scheme (`e.com/a`, `a@b.dk`, `/tmp/a.pdf`): an
 *  app link's text must name its scheme, so it always says which app runs it. */
const SCHEMELESS_TEXT = new Set(['http:', 'https:', 'mailto:', 'file:']);
const NAMES_SCHEME = /^[a-z][a-z\d+.-]*:\/\/|^mailto:/i;
/** A URL's authority as written, before the parser maps it. */
const AUTHORITY = /^[a-z][a-z\d+.-]*:\/\/([^/?#]*)/i;
const NON_ASCII = /\P{ASCII}/u;

const OPENED: LinkOutcome = { status: 'opened' };
const MALFORMED: LinkOutcome = { status: 'refused', reason: 'malformed' };
const CHANGED: LinkOutcome = { status: 'refused', reason: 'changed' };

const actionTarget = (a: Action): string => (a.kind === 'external' ? a.url : a.path);
const handlerOf = (a: Action): string | undefined =>
  a.kind === 'external' ? a.appName : undefined;
const sameAction = (a: Action, b: Action): boolean =>
  a.kind === b.kind && actionTarget(a) === actionTarget(b) && handlerOf(a) === handlerOf(b);

const parse = (s: string): URL | null => {
  try {
    return new URL(s);
  } catch {
    return null;
  }
};

/**
 * The host a reading names reads as the target's: written in ASCII, or already the target's
 * hostname. IDNA maps a Cyrillic lookalike or a division slash (`∕`) to another site's punycode.
 */
function hostReadsAsTarget(reading: string, target: URL): boolean {
  const authority = AUTHORITY.exec(reading)?.[1];
  if (authority === undefined) return true;
  const host = authority.replace(/^.*@/, '').replace(/:\d*$/, '');
  return !NON_ASCII.test(host) || host.toLowerCase() === target.hostname;
}

/**
 * The text is the link it opens: the same URL once both are parsed (so host case and a bare host's
 * slash don't count), or, for a page, a mail or a file, that URL without its scheme. A URL with a
 * user name always asks: `https://bank.com@evil.com` goes to evil.com. A backslash never counts
 * but in a Windows path: the parser reads it as a slash, so `https://evil.com\@good.com` would equal
 * `https://evil.com/@good.com`.
 */
function textIsTarget(text: string, target: URL, windows: boolean): boolean {
  const shown = text.trim();
  if (!shown || target.username || target.password) return false;
  if (shown.includes('\\') && !(windows && target.protocol === 'file:')) return false;
  const readings = [shown];
  if (SCHEMELESS_TEXT.has(target.protocol) && !NAMES_SCHEME.test(shown))
    readings.push(
      target.protocol === 'mailto:' ? `mailto:${shown}` : `${target.protocol}//${shown}`,
    );
  return readings.some((r) => hostReadsAsTarget(r, target) && parse(r)?.href === target.href);
}

/** A mail link's recipient as the person reads it, decoded and cleaned. */
function recipient(url: URL): string {
  try {
    return visibleText(decodeURIComponent(url.pathname), MAX_SHOWN_TEXT);
  } catch {
    // classifyLink refuses an undecodable address; shown as it is otherwise.
    return visibleText(url.pathname, MAX_SHOWN_TEXT);
  }
}

export function createLinkOpener(deps: LinkOpenerDeps): LinkOpener {
  // Fails closed until the renderer's first push: no user scheme, nothing remembered.
  let settings: LinkSettings = NO_LINK_SETTINGS;
  const tickets = new Map<string, { request: LinkRequest; action: Action; expires: number }>();

  const classify = (url: string, roots: readonly string[]): LinkVerdict =>
    classifyLink(url, {
      platform: deps.platform,
      settings,
      roots,
      localHost: deps.localHost,
      realpath: deps.realpath,
    });

  async function run(action: Action): Promise<LinkOutcome> {
    if (action.kind === 'external') {
      try {
        await deps.openExternal(action.url);
      } catch (err) {
        // Expected (no browser, no app for the scheme), so an answer, not an exception for telemetry.
        throw new IpcError(err instanceof Error ? err.message : String(err), 'UNAVAILABLE');
      }
    } else if (action.kind === 'reveal') deps.showItemInFolder(action.path);
    else {
      // The path was resolved just now; a swap between that and the OS opening it can't be closed
      // through `shell.openPath`, which takes a path, not an open file.
      const error = await deps.openPath(action.path);
      // Expected (no app opens the type), so an answer, not an exception for telemetry.
      if (error) throw new IpcError(error, 'UNAVAILABLE');
    }
    return OPENED;
  }

  function issue(request: LinkRequest, action: Action): string {
    const now = deps.now();
    for (const [id, t] of tickets) if (t.expires < now) tickets.delete(id);
    // A Map iterates in insertion order: the first key is the oldest.
    if (tickets.size >= MAX_PENDING_TICKETS) tickets.delete(tickets.keys().next().value!);
    const id = randomUUID();
    tickets.set(id, { request, action, expires: now + TICKET_TTL_MS });
    return id;
  }

  /** The handler's name for display only; remembering keys on the scheme. */
  function appName(scheme: string): string {
    // Only `<scheme>://`: the OS needs no more to name a handler, and the link's text stays out of it.
    const raw = deps.appNameForProtocol(`${scheme}://`);
    return visibleText(visibleText(raw).replace(/\.desktop$/i, ''), MAX_APP_NAME);
  }

  /** What a plan that asks nothing asks once its link's text names another target. */
  function textAsk(text: string, action: Unasked): LinkAsk | undefined {
    const windows = deps.platform === 'win32';
    const target =
      action.kind === 'open' ? pathToFileURL(action.path, { windows }) : parse(action.url)!;
    if (textIsTarget(text, target, windows)) return undefined;
    const ask = (destination: 'page' | 'mail' | 'app' | 'file', name: string, href: string) =>
      ({ kind: 'text', text: visibleText(text, MAX_SHOWN_TEXT), destination, name, href }) as const;
    if (action.kind === 'open') {
      const file = visibleText(action.path, MAX_SHOWN_PATH);
      return ask('file', file, file);
    }
    const href = visibleText(action.url);
    if (action.appName) return ask('app', action.appName, href);
    return target.protocol === 'mailto:'
      ? ask('mail', recipient(target), href)
      : ask('page', target.hostname, href);
  }

  function plan(request: LinkRequest): Plan {
    const next = classified(request);
    if (!('action' in next) || next.ask || request.text === undefined) return next;
    const ask = textAsk(request.text, next.action);
    return ask ? { action: next.action, ask } : next;
  }

  function classified({ url, taskId }: LinkRequest): Plan {
    const root = taskId === undefined ? undefined : deps.taskRoot(taskId);
    const verdict = classify(url, root === undefined ? [] : [root]);
    switch (verdict.kind) {
      case 'web':
        return { action: { kind: 'external', url: verdict.url } };
      case 'app': {
        const shownName = appName(verdict.scheme);
        if (!shownName) return { outcome: { status: 'noHandler', scheme: verdict.scheme } };
        const action: Action = { kind: 'external', url: verdict.url, appName: shownName };
        if (!verdict.ask) return { action };
        return {
          action,
          ask: {
            kind: 'app',
            scheme: verdict.scheme,
            appName: shownName,
            // Uncapped: classifyLink bounds the href, so the person sees all of what they agree to.
            url: visibleText(verdict.url),
          },
        };
      }
      case 'project-file':
        return {
          outcome: {
            status: 'inDash',
            // Only a known task gives a root, so taskId is set here.
            taskId: taskId!,
            path: verdict.rel,
            line: verdict.line,
            col: verdict.col,
          },
        };
      case 'outside-file': {
        if (verdict.open === 'direct') return { action: { kind: 'open', path: verdict.path } };
        const kind = verdict.open === 'reveal' ? 'reveal' : 'open';
        const name = (deps.platform === 'win32' ? path.win32 : path.posix).basename(verdict.path);
        return {
          action: { kind, path: verdict.path },
          ask: {
            kind: 'file',
            name: visibleText(name, MAX_SHOWN_PATH),
            path: visibleText(verdict.path, MAX_SHOWN_PATH),
            ext: visibleText(verdict.ext, MAX_SHOWN_PATH),
            action: kind,
            rememberable: kind === 'open' && isRememberableFileType(verdict.ext),
          },
        };
      }
      case 'refused':
        return { outcome: { status: 'refused', reason: verdict.reason, scheme: verdict.scheme } };
    }
  }

  return {
    async open(request) {
      const next = plan(request);
      if ('outcome' in next) return next.outcome;
      if (!next.ask) return run(next.action);
      return { status: 'confirm', ticket: issue(request, next.action), ask: next.ask };
    },

    async confirm({ ticket }) {
      const pending = tickets.get(ticket);
      tickets.delete(ticket);
      if (!pending || pending.expires < deps.now()) return MALFORMED;
      // Classified again: since the person was asked, a file may have been swapped for a link, or the
      // settings that allowed the link withdrawn. Only what they agreed to runs.
      const current = plan(pending.request);
      if (!('action' in current) || !sameAction(current.action, pending.action)) return CHANGED;
      return run(pending.action);
    },

    fromWindow(url, win) {
      const verdict = classify(url, []);
      if (verdict.kind === 'web') {
        // No one awaits a window-open's answer, so a refusal is logged here, never left unhandled.
        run({ kind: 'external', url: verdict.url }).catch((err: unknown) => {
          caught('linkOpener.newWindow', err, 'a new-window link was not opened');
        });
      } else if (!(verdict.kind === 'refused' && verdict.scheme === 'about')) {
        // The renderer's flow asks main again through `open`, with its task, and tells the person.
        deps.forward(win, url);
      }
    },

    async openWeb(url) {
      const verdict = classify(url, []);
      if (verdict.kind !== 'web') throw new IpcError('Not a web link', 'VALIDATION');
      await run({ kind: 'external', url: verdict.url });
    },

    setSettings(raw) {
      settings = sanitizeLinkSettings(raw);
    },
  };
}

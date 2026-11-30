import { randomUUID } from 'crypto';
import path from 'path';
import type { BrowserWindow } from 'electron';
import {
  classifyLink,
  NO_LINK_SETTINGS,
  sanitizeLinkSettings,
  type LinkAsk,
  type LinkContext,
  type LinkOutcome,
  type LinkSettings,
  type LinkVerdict,
} from '@shared/links';
import { IpcError } from './errors';

/** What the opener reaches the OS and the app through; `main.ts` passes Electron's (`linkOpenerDeps`). */
export interface LinkOpenerDeps {
  openExternal(url: string): Promise<void>;
  /** Electron's `shell.openPath`: an error message, empty on success. */
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): void;
  /** Electron's `app.getApplicationNameForProtocol`, unsanitised. */
  appNameForProtocol(protocol: string): string;
  /** Must be the native resolver, nearest existing ancestor for a missing file (D170). */
  realpath(absPath: string): string;
  platform: LinkContext['platform'];
  localHost: string;
  /** The task's worktree, or undefined for a task Dash doesn't know. */
  taskRoot(taskId: string): string | undefined;
  /** Hands a link from a new window to that window's own link flow (`links:incoming`). */
  forward(win: BrowserWindow, url: string): void;
  now(): number;
}

/** Main's only door from a link to the OS: it classifies every request itself (D167). */
export interface LinkOpener {
  open(args: { url: string; taskId?: string }): Promise<LinkOutcome>;
  /** Runs what a `confirm` outcome's ticket was issued for, once. */
  confirm(args: { ticket: string }): Promise<LinkOutcome>;
  /** A link a page tried to open in a new window. */
  fromWindow(url: string, win: BrowserWindow): void;
  /** Opens a web link and refuses anything else. */
  openWeb(url: string): Promise<void>;
  setSettings(raw: unknown): void;
}

/** What a confirmed ticket does; only these, never the link as given. */
type Action =
  | { kind: 'external'; url: string }
  | { kind: 'open'; path: string }
  | { kind: 'reveal'; path: string };

const TICKET_TTL_MS = 2 * 60_000;
const MAX_PENDING_TICKETS = 20;
const MAX_APP_NAME = 60;
/** Control and format characters (bidi overrides among them) and line breaks: a name must read as it is. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const OPENED: LinkOutcome = { status: 'opened' };
const MALFORMED: LinkOutcome = { status: 'refused', reason: 'malformed' };

export function createLinkOpener(deps: LinkOpenerDeps): LinkOpener {
  // Fails closed until the renderer's first push: no user scheme, nothing remembered (D167).
  let settings: LinkSettings = NO_LINK_SETTINGS;
  const tickets = new Map<string, { action: Action; expires: number }>();

  const classify = (url: string, roots: readonly string[]): LinkVerdict =>
    classifyLink(url, {
      platform: deps.platform,
      settings,
      roots,
      localHost: deps.localHost,
      realpath: deps.realpath,
    });

  async function run(action: Action): Promise<LinkOutcome> {
    if (action.kind === 'external') await deps.openExternal(action.url);
    else if (action.kind === 'reveal') deps.showItemInFolder(action.path);
    else {
      const error = await deps.openPath(action.path);
      if (error) throw new Error(error);
    }
    return OPENED;
  }

  function issue(action: Action): string {
    const now = deps.now();
    for (const [id, t] of tickets) if (t.expires < now) tickets.delete(id);
    // A Map iterates in insertion order: the first key is the oldest.
    if (tickets.size >= MAX_PENDING_TICKETS) tickets.delete(tickets.keys().next().value!);
    const id = randomUUID();
    tickets.set(id, { action, expires: now + TICKET_TTL_MS });
    return id;
  }

  /** The handler's name for display only; remembering keys on the scheme (D167). */
  function appName(scheme: string): string {
    // Only `<scheme>://`: the OS needs no more to name a handler, and the link's text stays out of it.
    const raw = deps.appNameForProtocol(`${scheme}://`);
    const name = raw
      .replace(UNSEEN, '')
      .trim()
      .replace(/\.desktop$/i, '')
      .trim();
    return [...name].slice(0, MAX_APP_NAME).join('');
  }

  async function open({ url, taskId }: { url: string; taskId?: string }): Promise<LinkOutcome> {
    const root = taskId === undefined ? undefined : deps.taskRoot(taskId);
    const verdict = classify(url, root === undefined ? [] : [root]);
    switch (verdict.kind) {
      case 'web':
        return run({ kind: 'external', url: verdict.url });
      case 'app': {
        const name = appName(verdict.scheme);
        if (!name) return { status: 'noHandler', scheme: verdict.scheme };
        const action: Action = { kind: 'external', url: verdict.url };
        if (!verdict.ask) return run(action);
        const ask: LinkAsk = {
          kind: 'app',
          scheme: verdict.scheme,
          appName: name,
          url: verdict.url,
        };
        return { status: 'confirm', ticket: issue(action), ask };
      }
      case 'project-file':
        // Only a known task gives a root, so taskId is set here.
        return {
          status: 'inDash',
          taskId: taskId!,
          path: verdict.rel,
          line: verdict.line,
          col: verdict.col,
        };
      case 'outside-file': {
        if (verdict.open === 'direct') return run({ kind: 'open', path: verdict.path });
        const action = verdict.open === 'reveal' ? 'reveal' : 'open';
        const name = (deps.platform === 'win32' ? path.win32 : path.posix).basename(verdict.path);
        return {
          status: 'confirm',
          ticket: issue({ kind: action, path: verdict.path }),
          ask: { kind: 'file', name, path: verdict.path, ext: verdict.ext, action },
        };
      }
      case 'refused':
        return { status: 'refused', reason: verdict.reason, scheme: verdict.scheme };
    }
  }

  return {
    open,

    async confirm({ ticket }) {
      const pending = tickets.get(ticket);
      tickets.delete(ticket);
      if (!pending || pending.expires < deps.now()) return MALFORMED;
      return run(pending.action);
    },

    fromWindow(url, win) {
      const verdict = classify(url, []);
      if (verdict.kind === 'web') {
        deps.openExternal(verdict.url).catch((err: unknown) => {
          console.warn('[links] opening a new-window link failed', err);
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

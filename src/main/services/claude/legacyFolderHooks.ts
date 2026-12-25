import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { writeFileAtomic } from '@main/utils/atomicWrite';

/**
 * Until a task's hooks went into its own settings file (taskHooks.ts), Dash
 * wrote them, a statusLine and the commit attribution into the folder's
 * `.claude/settings.local.json` and took them out as it quit. A Dash that
 * didn't quit cleanly left them there: they would post beside a session's own
 * hooks, and blank the status line of a `claude` the person runs in the
 * folder. This takes them out at a task's start and keeps the person's own
 * entries.
 */

/**
 * Every endpoint Dash's HookServer served while hooks lived in the folder
 * file. Matched on any port: HookServer binds a fresh one each launch.
 */
const LEGACY_HOOK_ENDPOINTS: ReadonlySet<string> = new Set([
  'stop',
  'busy',
  'session-start',
  'session-end',
  'inbox',
  'agent-startup',
  'notification',
  'context',
  'tool-start',
  'tool-end',
  'stop-failure',
  'compact-start',
  'compact-end',
  'post-tool-use-failure',
  'permission-request',
  'subagent-start',
  'subagent-stop',
  'elicitation',
  'elicitation-result',
]);

/**
 * Anchored for an http hook's `url`, so a user's own dev server on
 * `/hook/stop` isn't taken for Dash's; unanchored inside a `command`, where
 * the URL sits in a curl call with the port as `$P` (or the older
 * `$DASH_HOOK_PORT`).
 */
const DASH_URL_FULL_RE = /^https?:\/\/127\.0\.0\.1:\d+\/hook\/([a-z-]+)(\?|$)/i;
const DASH_URL_SUBSTR_RE = /https?:\/\/127\.0\.0\.1:(?:\d+|\$DASH_HOOK_PORT|\$P)\/hook\/([a-z-]+)/i;

/**
 * The context-injection hook's base64 decode (POSIX or PowerShell), as Dash
 * wrote it before the `__dash` brand. Anchored both ends.
 */
const DASH_BASE64_DECODE_RE =
  /^echo '[A-Za-z0-9+/=]*' \| base64 -[Dd]$|^powershell\.exe -NoProfile -Command "\[Console\]::Out\.Write\(\[System\.Text\.Encoding\]::UTF8\.GetString\(\[Convert\]::FromBase64String\('[A-Za-z0-9+/=]*'\)\)\)"$/;

function urlFieldIsDashEndpoint(url: string): boolean {
  const m = url.match(DASH_URL_FULL_RE);
  return m !== null && LEGACY_HOOK_ENDPOINTS.has(m[1]!.toLowerCase());
}

function commandLooksLikeDash(s: string): boolean {
  const m = s.match(DASH_URL_SUBSTR_RE);
  if (m !== null && LEGACY_HOOK_ENDPOINTS.has(m[1]!.toLowerCase())) return true;
  return DASH_BASE64_DECODE_RE.test(s);
}

/**
 * A Dash-authored hook: the `__dash` brand, else its URL or command shape, for
 * a hook another tool stripped the brand from or one written before it.
 */
export function isDashOwnedHook(h: unknown): boolean {
  if (!h || typeof h !== 'object') return false;
  if ((h as { __dash?: unknown }).__dash === true) return true;

  const url = (h as { url?: unknown }).url;
  if (typeof url === 'string' && urlFieldIsDashEndpoint(url)) return true;

  const command = (h as { command?: unknown }).command;
  if (typeof command === 'string' && commandLooksLikeDash(command)) return true;

  return false;
}

export function entryIsDashOwned(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false;
  const hooks = (entry as { hooks?: unknown }).hooks;
  if (!Array.isArray(hooks)) return false;
  return hooks.some((h) => isDashOwnedHook(h));
}

/**
 * Take what Dash left in the folder's settings.local.json out of it: its hook
 * entries, its statusLine, and the attribution it wrote beside them. A file
 * left empty is removed; one with nothing of Dash's, or one that doesn't
 * parse, is not touched.
 */
export function removeLegacyFolderHooks(cwd: string): void {
  const settingsPath = path.join(cwd, '.claude', 'settings.local.json');
  try {
    if (!fs.existsSync(settingsPath)) return;
    const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    const settings = raw as Record<string, unknown>;
    let found = false;

    const hooks = settings.hooks;
    if (hooks && typeof hooks === 'object' && !Array.isArray(hooks)) {
      const byEvent = hooks as Record<string, unknown>;
      for (const [event, entries] of Object.entries(byEvent)) {
        if (!Array.isArray(entries)) continue;
        const own = entries.filter((e) => !entryIsDashOwned(e));
        if (own.length === entries.length) continue;
        found = true;
        if (own.length === 0) delete byEvent[event];
        else byEvent[event] = own;
      }
      if (Object.keys(byEvent).length === 0) delete settings.hooks;
    }
    if (isDashOwnedHook(settings.statusLine)) {
      found = true;
      delete settings.statusLine;
    }
    if (!found) return;
    // Dash wrote its attribution in the same write as its hooks.
    delete settings.attribution;

    if (Object.keys(settings).length === 0) fs.unlinkSync(settingsPath);
    else writeFileAtomic(settingsPath, JSON.stringify(settings, null, 2) + '\n');
  } catch (err) {
    caught('legacyFolderHooks.remove', err, `${settingsPath} left as it is`);
  }
}

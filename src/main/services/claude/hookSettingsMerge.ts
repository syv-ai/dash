/**
 * The settings.local.json merge, pure so tests reach it without the DB or
 * native modules. The two `as const` lists are the one source of every event
 * and endpoint Dash writes; a hook naming one not listed fails the build.
 */

export type HttpHook = { type: 'http'; url: string; async?: boolean };
export type CommandHook = { type: 'command'; command: string; async?: boolean };
export type Hook = (HttpHook | CommandHook) & { __dash?: true };
export type HookEntry = { matcher: string; hooks: Hook[] };

/**
 * Every hook event Dash has ever written: entries under these may be Dash's
 * to replace. `PostToolUseFailure` is no longer written but stays so its
 * stale entries are dropped; `Subagent*` are written again since S3,
 * `PermissionRequest` since H3.
 */
export const DASH_HOOK_EVENTS = [
  'Stop',
  'UserPromptSubmit',
  'Notification',
  'PreToolUse',
  'PostToolUse',
  'StopFailure',
  'PreCompact',
  'PostCompact',
  'SessionStart',
  'SessionEnd',
  'PostToolUseFailure',
  'PermissionRequest',
  'SubagentStart',
  'SubagentStop',
  'Elicitation',
  'ElicitationResult',
] as const;

export type DashHookEvent = (typeof DASH_HOOK_EVENTS)[number];

/**
 * Every endpoint Dash's HookServer has ever served, old ones included so
 * their entries are cleaned up. Matched on any port: HookServer binds a fresh
 * ephemeral port each launch, so an earlier session's URLs name a dead one.
 */
export const DASH_HOOK_ENDPOINTS = [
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
] as const;

export type DashHookEndpoint = (typeof DASH_HOOK_ENDPOINTS)[number];

const DASH_ENDPOINT_SET: ReadonlySet<string> = new Set(DASH_HOOK_ENDPOINTS);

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
 * wrote it before the `__dash` brand: without this it would be kept as user
 * content and duplicated. Anchored both ends.
 */
const DASH_BASE64_DECODE_RE =
  /^echo '[A-Za-z0-9+/=]*' \| base64 -[Dd]$|^powershell\.exe -NoProfile -Command "\[Console\]::Out\.Write\(\[System\.Text\.Encoding\]::UTF8\.GetString\(\[Convert\]::FromBase64String\('[A-Za-z0-9+/=]*'\)\)\)"$/;

function urlFieldIsDashEndpoint(url: string): boolean {
  const m = url.match(DASH_URL_FULL_RE);
  return m !== null && DASH_ENDPOINT_SET.has(m[1]!.toLowerCase());
}

function commandLooksLikeDash(s: string): boolean {
  const m = s.match(DASH_URL_SUBSTR_RE);
  if (m !== null && DASH_ENDPOINT_SET.has(m[1]!.toLowerCase())) return true;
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
 * The user's entries verbatim, Dash's old ones dropped and its fresh ones
 * appended; an event left empty is dropped, not written as `[]`.
 */
export function mergeHookEntries(
  existing: Record<string, HookEntry[] | undefined>,
  dash: Record<string, HookEntry[] | undefined>,
): Record<string, HookEntry[]> {
  const merged: Record<string, HookEntry[]> = {};
  const dashEventSet = new Set<string>(DASH_HOOK_EVENTS);
  for (const [event, userEntries] of Object.entries(existing)) {
    if (userEntries === undefined) continue;
    if (!Array.isArray(userEntries)) {
      // A hand-edited non-array value: Claude Code rejects it too, but it is
      // overwritten, so at least log it.
      console.warn(
        `[hookSettingsMerge] Skipping non-array value for event "${event}" — overwriting on next write.`,
      );
      continue;
    }
    merged[event] = dashEventSet.has(event)
      ? userEntries.filter((e) => !entryIsDashOwned(e))
      : userEntries;
  }
  for (const [event, entries] of Object.entries(dash)) {
    if (!entries) continue;
    const preserved = merged[event] ?? [];
    merged[event] = [...preserved, ...entries];
  }
  for (const event of Object.keys(merged)) {
    if (merged[event]!.length === 0) delete merged[event];
  }
  return merged;
}

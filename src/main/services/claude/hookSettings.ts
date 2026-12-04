import * as fs from 'fs';
import * as path from 'path';
import { toastRenderer } from '@main/utils/toast';
import { hookServer, getHookPortFilePath } from './HookServer';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { ownSessionGuard, taskIdExpansion } from './hookSessionGuard';
import {
  type HookEntry,
  type CommandHook,
  type DashHookEndpoint,
  type DashHookEvent,
  DASH_HOOK_EVENTS,
  entryIsDashOwned,
  mergeHookEntries,
} from './hookSettingsMerge';
import { WAIT_NOTIFICATIONS } from './hookPayload';

/**
 * `.claude/settings.local.json`: the hooks, statusLine, commit attribution and
 * MCP pre-grant that wire a Claude Code process to Dash's HookServer.
 * ptyManager drives the live refresh (refreshActivePtyHooks) over its `ptys`.
 */

/** Tracks all settings.local.json paths Dash has written hooks to, for cleanup on exit. */
const writtenSettingsPaths = new Set<string>();

/**
 * The session's inbox socket and token as headers (HookServer.inboxFromHeaders),
 * for curl to read on fd 3 (`-H @/dev/fd/3`) from this heredoc, as dashctl
 * sends its token: not in curl's argv, which any process can read with `ps`.
 * The delimiter is unquoted so `sh` expands the variables; an unset one sends
 * an empty header, which HookServer ignores. The command goes on after it on
 * a new line.
 */
export const INBOX_HEADERS_HEREDOC =
  ' 3<<DASH_INBOX\n' +
  'X-Dash-Messaging-Socket: $CLAUDE_CODE_MESSAGING_SOCKET\n' +
  'X-Dash-Messaging-Token: $CLAUDE_CODE_MESSAGING_TOKEN\n' +
  'DASH_INBOX\n';

/**
 * The folder the session started in, as a header for the statusLine
 * (HookServer.sessionDirFromHeaders), sent on fd 3 like the inbox headers.
 * Claude Code sets `CLAUDE_PROJECT_DIR` for the statusLine command, and it
 * stays on the start folder when the session enters another worktree, where
 * the payload's `workspace.project_dir` follows it (verified live, 2.1.336).
 * Unset or empty, curl sends no header at all, which reports as drift.
 */
const SESSION_DIR_HEADER_HEREDOC =
  ' 3<<DASH_SESSION_DIR\n' + 'X-Dash-Session-Dir: $CLAUDE_PROJECT_DIR\n' + 'DASH_SESSION_DIR\n';

const DASH_DEFAULT_ATTRIBUTION =
  '\n\nCo-Authored-By: Claude <noreply@anthropic.com> via Dash <dash@syv.ai>';

// Commit attribution setting: undefined = "default" (use Dash attribution),
// '' = "none" (suppress attribution), any other string = custom text.
let commitAttributionSetting: string | undefined = undefined;

/** Set the commit-attribution value.
 *  For the next settings write only; ptyManager.setCommitAttribution rewrites live sessions. */
export function setCommitAttributionValue(value: string | undefined): void {
  commitAttributionSetting = value;
}

function realPathOr(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}

/** The brand the merge module recognizes a Dash hook by on the next rewrite. */
function tagDash<T extends CommandHook>(hook: T): T & { __dash: true } {
  return { ...hook, __dash: true };
}

/** One toast for hook-write trouble, however many tasks hit it at once. */
const HOOKS_TOAST_KEY = 'hooks:settings.local.json';

export type HookWriteResult = { ok: true } | { ok: false; settingsPath: string; error: string };

/**
 * Write the task's hooks and statusLine into .claude/settings.local.json,
 * keeping the user's own entries under the same events. Toasts and logs a
 * failed write itself; the result is for callers that need to know.
 */
export function writeHookSettings(cwd: string, ptyId: string): HookWriteResult {
  const port = hookServer.port;
  const claudeDir = path.join(cwd, '.claude');
  const settingsPath = path.join(claudeDir, 'settings.local.json');

  // Unreachable in normal startup (main.ts awaits hookServer.start() before
  // IPC); surface a caller outside that path loudly.
  if (port === 0) {
    console.error(
      '[writeHookSettings] HookServer port not bound — settings.local.json not updated. ' +
        `Likely a startup-ordering bug (caller invoked before hookServer.start() resolved). cwd=${cwd}`,
    );
    toastRenderer({
      kind: 'error',
      key: HOOKS_TOAST_KEY,
      title: 'Hook server not ready',
      description: `Task hooks couldn't be written for ${path.basename(cwd)}. Restart Dash to recover.`,
    });
    return { ok: false, settingsPath, error: 'HookServer port not bound' };
  }

  // Hooks post to the HookServer via a guarded curl command, NOT a baked
  // `type: "http"` URL. The port is read at runtime from a file Dash writes
  // while it runs (HookServer.getHookPortFilePath), for three reasons:
  //   1. The HookServer binds a fresh ephemeral port each launch, while the
  //      task session lives on under Claude Code's supervisor — and the
  //      supervisor freezes the dispatch-time environment into the job and
  //      reuses it on every respawn, so a port in the env would go stale on
  //      the first Dash restart.
  //   2. A session running while Dash is closed (or one the user launched
  //      outside Dash in the same worktree) finds no file, and the
  //      `|| exit 0` guards make every hook a silent no-op instead of an
  //      ECONNREFUSED error.
  //   3. The file lives under userData, so a second Dash with its own data
  //      directory never receives another instance's hooks.
  // The payload arrives on stdin; `-d @-` forwards it as the POST body.
  // POSIX sh: Claude Code runs command hooks via `sh -c` on macOS/Linux, so
  // fish/zsh users are fine too, and through Git Bash on Windows, so no win32
  // branch, unlike the context hook below, whose base64 decode differs by OS.
  const portFile = getHookPortFilePath().replace(/"/g, '\\"');
  // POSIX like the rest; on Windows the hooks stay unguarded.
  const guard = process.platform === 'win32' ? '' : ownSessionGuard([cwd, realPathOr(cwd)]);
  const postCommand = (endpoint: DashHookEndpoint, headers?: string): string => {
    const url = `http://127.0.0.1:$P/hook/${endpoint}?ptyId=${taskIdExpansion(ptyId)}`;
    return (
      `P=$(cat "${portFile}" 2>/dev/null) || exit 0; [ -n "$P" ] || exit 0; ` +
      `curl -s --max-time 2 -X POST -H 'Content-Type: application/json'${headers ? ' -H @/dev/fd/3' : ''} -d @- "${url}" >/dev/null 2>&1` +
      (headers ?? '; ') +
      'exit 0'
    );
  };

  const commandHook = (
    endpoint: DashHookEndpoint,
    async?: boolean,
    inbox?: boolean,
  ): CommandHook => ({
    type: 'command' as const,
    command: guard + postCommand(endpoint, inbox ? INBOX_HEADERS_HEREDOC : undefined),
    ...(async ? { async: true } : {}),
  });

  const dashCmd = (endpoint: DashHookEndpoint, async?: boolean) =>
    tagDash(commandHook(endpoint, async));
  /** A hook that also reports the session's inbox (taskInbox.ts). Claude Code
   *  exports both variables to hooks before SessionStart. */
  const inboxCmd = (endpoint: DashHookEndpoint, async?: boolean) =>
    tagDash(commandHook(endpoint, async, true));

  // Typed against DashHookEvent so a typo'd event key fails the build.
  const dashEntries: Partial<Record<DashHookEvent, HookEntry[]>> = {
    Stop: [{ matcher: '', hooks: [dashCmd('stop')] }],
    UserPromptSubmit: [{ matcher: '', hooks: [inboxCmd('busy')] }],
    // One entry per type Dash acts on; the rest never reach Dash.
    Notification: Object.keys(WAIT_NOTIFICATIONS).map((matcher) => ({
      matcher,
      hooks: [dashCmd('notification')],
    })),
    PreToolUse: [{ matcher: '*', hooks: [dashCmd('tool-start', true)] }],
    PostToolUse: [{ matcher: '*', hooks: [dashCmd('tool-end', true)] }],
    PreCompact: [{ matcher: '*', hooks: [dashCmd('compact-start', true)] }],
    // PostCompact (2.1.76) and StopFailure (2.1.78) predate MIN_CLAUDE_VERSION;
    // gate a newer hook with isClaudeVersionAtLeast (GH #127).
    PostCompact: [{ matcher: '*', hooks: [dashCmd('compact-end', true)] }],
    StopFailure: [{ matcher: '*', hooks: [dashCmd('stop-failure')] }],
    SessionEnd: [{ matcher: '*', hooks: [dashCmd('session-end', true)] }],
    // Background subagents keep the task working after its own turn ends.
    // Synchronous, so each lands before the turn its report starts.
    // Both predate MIN_CLAUDE_VERSION.
    SubagentStart: [{ matcher: '', hooks: [dashCmd('subagent-start')] }],
    SubagentStop: [{ matcher: '', hooks: [dashCmd('subagent-stop')] }],
    // An MCP elicitation turns the task to needs at once (the
    // elicitation_dialog notification waits ~6 s) and back when answered.
    // Async, so Claude Code ignores whatever the hook prints: it can
    // never answer, decline or rewrite the elicitation for the user. Both
    // predate MIN_CLAUDE_VERSION.
    Elicitation: [{ matcher: '', hooks: [dashCmd('elicitation', true)] }],
    // A permission prompt turns the task to needs the moment it opens; the
    // permission_prompt notification only comes ~6 s later. Async, so
    // Claude Code reads no decision from it and the user's prompt decides.
    // It doesn't fire for calls a rule or mode allows (verified live).
    PermissionRequest: [{ matcher: '', hooks: [dashCmd('permission-request', true)] }],
    ElicitationResult: [{ matcher: '', hooks: [dashCmd('elicitation-result', true)] }],
  };

  // SessionStart(clear|compact) → defensive idle: /clear and auto-compact
  // reset the session, so a prior busy state is stale. Resume isn't wired: the
  // next UserPromptSubmit / PreToolUse re-establishes busy. The no-matcher
  // entry fires for every source and only reports the inbox, not activity.
  const sessionStartEntries: HookEntry[] = [
    { matcher: 'clear', hooks: [dashCmd('session-start', true)] },
    { matcher: 'compact', hooks: [dashCmd('session-start', true)] },
  ];

  dashEntries.SessionStart = [
    ...sessionStartEntries,
    { matcher: '', hooks: [inboxCmd('inbox', true)] },
  ];

  try {
    // Only inside an existing working directory: a recursive mkdir through a
    // missing cwd leaves a `.claude/` husk where a pruned worktree had been.
    if (!fs.existsSync(cwd)) {
      return { ok: false, settingsPath, error: `working directory does not exist: ${cwd}` };
    }
    if (!fs.existsSync(claudeDir)) {
      fs.mkdirSync(claudeDir, { recursive: true });
    }

    let existing: Record<string, unknown> = {};
    if (fs.existsSync(settingsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) as unknown;
        // JSON.parse accepts "null", "42", "[]": only a plain object merges.
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        } else {
          throw new Error(`settings.local.json is not a JSON object (got ${typeof parsed})`);
        }
      } catch (err) {
        // Back up before overwriting; if the backup fails, never overwrite.
        const backupPath = `${settingsPath}.corrupt-${Date.now()}.bak`;
        try {
          fs.renameSync(settingsPath, backupPath);
          console.error(
            `[writeHookSettings] settings.local.json corrupt at ${settingsPath}; backed up to ${backupPath}`,
            err,
          );
          toastRenderer({
            kind: 'warning',
            title: 'settings.local.json was unreadable',
            description: `Backed up to ${path.basename(backupPath)} and rewritten.`,
          });
        } catch (renameErr) {
          console.error(
            '[writeHookSettings] Failed to back up corrupt file; leaving on-disk file intact:',
            renameErr,
          );
          toastRenderer({
            kind: 'error',
            key: HOOKS_TOAST_KEY,
            title: "settings.local.json is corrupt and couldn't be backed up",
            description: `Hooks are off for this task. Fix or remove ${path.basename(settingsPath)} manually.`,
          });
          return {
            ok: false,
            settingsPath,
            error: `corrupt settings.local.json; backup rename failed: ${renameErr instanceof Error ? renameErr.message : String(renameErr)}`,
          };
        }
      }
    }

    const existingHooks =
      existing.hooks && typeof existing.hooks === 'object'
        ? (existing.hooks as Record<string, HookEntry[] | undefined>)
        : {};

    const mergedHooks = mergeHookEntries(existingHooks, dashEntries);

    const merged: Record<string, unknown> = {
      ...existing,
      hooks: mergedHooks,
    };

    // The statusLine doubles as the context-usage reporter: it POSTs to the
    // context endpoint and discards output (so the bar stays blank). Same
    // port-file guard as the hooks, so it too no-ops outside Dash. No session
    // guard: it is one slot, the root task's wins in a worktree under it; it
    // posts the session's own task id (taskIdExpansion) and the folder the
    // session started in, and HookServer credits the report to the task there.
    merged.statusLine = {
      type: 'command',
      command: postCommand('context', SESSION_DIR_HEADER_HEREDOC),
    };

    const effectiveAttribution =
      commitAttributionSetting === undefined ? DASH_DEFAULT_ATTRIBUTION : commitAttributionSetting;
    merged.attribution = { commit: effectiveAttribution };

    // Pre-grant the project's .mcp.json servers, so each new worktree doesn't
    // ask "Allow this MCP server?" again: checking .mcp.json in was the opt-in.
    // (A named `enabledMcpjsonServers` list would mean reading .mcp.json on
    // every write.) Either key set by the user or team wins.
    if (
      typeof merged.enableAllProjectMcpServers !== 'boolean' &&
      !Array.isArray(merged.enabledMcpjsonServers)
    ) {
      merged.enableAllProjectMcpServers = true;
    }

    writeFileAtomic(settingsPath, JSON.stringify(merged, null, 2) + '\n');
    writtenSettingsPaths.add(settingsPath);
    return { ok: true };
  } catch (err) {
    console.error('[writeHookSettings] Failed:', err);
    toastRenderer({
      kind: 'error',
      key: HOOKS_TOAST_KEY,
      title: `Couldn't write ${path.basename(settingsPath)}`,
      description: 'Hooks are off for this task.',
    });
    return {
      ok: false,
      settingsPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Remove Dash's hooks and attribution from every settings.local.json this run wrote, keeping the user's entries. */
export function cleanupHookSettings(): void {
  for (const settingsPath of writtenSettingsPaths) {
    try {
      if (!fs.existsSync(settingsPath)) continue;

      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      const hooks = raw.hooks;

      if (hooks && typeof hooks === 'object') {
        for (const key of DASH_HOOK_EVENTS) {
          const entries = hooks[key];
          if (!Array.isArray(entries)) continue;
          const userOnly = entries.filter((e) => !entryIsDashOwned(e));
          if (userOnly.length === 0) delete hooks[key];
          else hooks[key] = userOnly;
        }
        if (Object.keys(hooks).length === 0) {
          delete raw.hooks;
        }
      }

      delete raw.statusLine;
      delete raw.attribution;

      if (Object.keys(raw).length === 0) {
        fs.unlinkSync(settingsPath);
      } else {
        writeFileAtomic(settingsPath, JSON.stringify(raw, null, 2) + '\n');
      }
    } catch (err) {
      console.error(`[cleanupHookSettings] Failed for ${settingsPath}:`, err);
    }
  }

  writtenSettingsPaths.clear();
}

/**
 * The SessionStart hook that re-injects a task's context on compact and clear,
 * which drop it. Not on startup (the initial prompt already submits it) or
 * resume. It goes in the task's own settings file (`onReset`), not the
 * settings.local.json that tasks sharing a folder share.
 */
export function taskContextHook(contextPrompt: string): CommandHook {
  const hookPayload = JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: contextPrompt },
  });
  // Base64 embeds user-controlled content in a shell command safely; quote
  // escaping is fragile with content from GitHub issues and ADO work items.
  const b64 = Buffer.from(hookPayload).toString('base64');
  // macOS decodes with `base64 -D`, Linux `base64 -d`; Windows has no base64,
  // so PowerShell does it.
  const command =
    process.platform === 'win32'
      ? `powershell.exe -NoProfile -Command "[Console]::Out.Write([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}')))"`
      : `echo '${b64}' | base64 ${process.platform === 'darwin' ? '-D' : '-d'}`;
  return { type: 'command', command };
}

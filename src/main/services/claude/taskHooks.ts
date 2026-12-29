import { getHookPortFilePath } from './HookServer';
import { isClaudeVersionAtLeast } from './claudeCli';
import {
  ANSWERS_REPORTED_QUERY,
  INTERRUPTS_REPORTED_QUERY,
  type DashHookEndpoint,
} from './hookEndpoints';
import { WAIT_NOTIFICATIONS } from './hookPayload';

/**
 * The hooks and statusLine that report a task's session to Dash's HookServer.
 * They go in the task's own settings file (`--settings`), so only the session
 * Dash started for the task runs them: not a `claude` the person or the agent
 * runs in the same folder (verified live, 2.1.337), and still the task's own
 * after the session enters another worktree.
 */

/**
 * How a hook's curl gets the session's inbox socket and token as headers
 * (HookServer.inboxFromHeaders): `options` among its arguments, `heredoc` after
 * its redirections, the command going on after it on a new line. Never as values
 * in curl's argv, which any process can read with `ps`. Either way a header
 * whose variable is unset or empty isn't sent.
 */
function inboxHeaders(): { options: string; heredoc: string } {
  // A Windows curl opens no `/dev/fd/3`: Git Bash rewrites it to a path in its
  // own folder. So curl reads the variables itself, which takes 8.3 or later.
  // The shell leaves out one that is unset or empty, as curl fails on importing
  // it, and up to 8.6 takes a default (`%NAME=`) over the variable's value.
  if (process.platform === 'win32') {
    const header = (name: string, variable: string) =>
      ` \${${variable}:+--variable %${variable} --expand-header "${name}: {{${variable}}}"}`;
    return {
      options:
        header('X-Dash-Messaging-Socket', 'CLAUDE_CODE_MESSAGING_SOCKET') +
        header('X-Dash-Messaging-Token', 'CLAUDE_CODE_MESSAGING_TOKEN'),
      heredoc: '',
    };
  }
  // The delimiter is unquoted so `sh` expands the variables.
  return {
    options: ' -H @/dev/fd/3',
    heredoc:
      ' 3<<DASH_INBOX\n' +
      'X-Dash-Messaging-Socket: $CLAUDE_CODE_MESSAGING_SOCKET\n' +
      'X-Dash-Messaging-Token: $CLAUDE_CODE_MESSAGING_TOKEN\n' +
      'DASH_INBOX\n',
  };
}

export type CommandHook = { type: 'command'; command: string; async?: boolean };
type HookEntry = { matcher: string; hooks: CommandHook[] };

/** The hook events Dash registers: a hook under any other key fails the build. */
type DashHookEvent =
  | 'Stop'
  | 'UserPromptSubmit'
  | 'Notification'
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PostToolUseFailure'
  | 'PostToolBatch'
  | 'Interrupt'
  | 'StopFailure'
  | 'PreCompact'
  | 'PostCompact'
  | 'SessionStart'
  | 'SessionEnd'
  | 'PermissionRequest'
  | 'SubagentStart'
  | 'SubagentStop'
  | 'Elicitation'
  | 'ElicitationResult';

/**
 * A hook's command for an endpoint; `inbox` adds the session's inbox headers,
 * `query` a parameter after the task's id, and `answers` prints what Dash
 * answers, for Claude Code to act on.
 */
type HookCommand = (
  endpoint: DashHookEndpoint,
  opts?: { inbox?: boolean; query?: string; answers?: boolean },
) => string;

/**
 * A command that posts its stdin to `/hook/<endpoint>` as `taskId`.
 *
 * A guarded curl, not a `type: "http"` URL, because the port is read at run
 * time from a file Dash writes while it runs (getHookPortFilePath):
 *   1. The HookServer binds a fresh port each launch, while the session lives
 *      on under Claude Code's supervisor, which keeps its settings as they
 *      were at its last respawn: a port written there would go stale on the
 *      first Dash restart.
 *   2. A session running while Dash is closed finds no file, and the
 *      `|| exit 0` guards make every hook a silent no-op, not an ECONNREFUSED.
 *   3. The file lives under userData, so a second Dash with its own data
 *      directory never receives another instance's hooks.
 * POSIX sh: Claude Code runs command hooks via `sh -c` on macOS/Linux and
 * through Git Bash on Windows.
 */
function postCommand(taskId: string): HookCommand {
  const portFile = getHookPortFilePath().replace(/"/g, '\\"');
  return (endpoint, { inbox = false, query, answers = false } = {}) => {
    const { options, heredoc } = inbox ? inboxHeaders() : { options: '', heredoc: '' };
    // `-f`: a refusal's text would go into the conversation as context.
    const output = answers ? '-f 2>/dev/null' : '>/dev/null 2>&1';
    return (
      `P=$(cat "${portFile}" 2>/dev/null) || exit 0; [ -n "$P" ] || exit 0; ` +
      `curl -s --max-time 2 -X POST -H 'Content-Type: application/json'${options} -d @- "http://127.0.0.1:$P/hook/${endpoint}?ptyId=${taskId}${query ? `&${query}` : ''}" ${output}${heredoc || '; '}` +
      'exit 0'
    );
  };
}

/** What a session's settings need to report to Dash. */
export interface TaskHooks {
  hooks: Partial<Record<DashHookEvent, HookEntry[]>>;
  /** Doubles as the context-usage reporter: it posts and prints nothing, so the bar stays blank. */
  statusLine: { type: 'command'; command: string };
}

/**
 * The task's hooks and statusLine, each posting as `taskId`. An event newer
 * than MIN_CLAUDE_VERSION must be gated with isClaudeVersionAtLeast: an
 * unknown key makes Claude Code drop the whole settings file. A change here
 * that a running session must take bumps TASK_SETTINGS_GENERATION.
 */
export function buildTaskHooks(taskId: string): TaskHooks {
  const command = postCommand(encodeURIComponent(taskId));
  const hook = (
    endpoint: DashHookEndpoint,
    async?: boolean,
    opts?: Parameters<HookCommand>[1],
  ): CommandHook => ({
    type: 'command',
    command: command(endpoint, opts),
    ...(async ? { async: true } : {}),
  });
  /** Also reports the session's inbox (taskInbox.ts). Claude Code exports
   *  both variables to hooks before SessionStart. */
  const inboxHook = (endpoint: DashHookEndpoint, async?: boolean) =>
    hook(endpoint, async, { inbox: true });
  // PostToolBatch is the only hook a deny with feedback fires, so only a
  // session with it may hold a wait through another call's start. Its
  // PermissionRequest and Elicitation say so themselves: a running job keeps the settings it
  // started on through a Dash upgrade or a Claude Code update. 2.1.328 is
  // the first changelog entry that names the hook, not the release that
  // added it, so the gate errs late.
  const answersReported = isClaudeVersionAtLeast(2, 1, 328);
  const interruptsReported = isClaudeVersionAtLeast(2, 1, 335);

  return {
    hooks: {
      Stop: [{ matcher: '', hooks: [hook('stop')] }],
      // Its answer names the session after the task (HookServer's busy).
      UserPromptSubmit: [
        { matcher: '', hooks: [hook('busy', false, { inbox: true, answers: true })] },
      ],
      // One entry per type Dash acts on; the rest never reach Dash.
      Notification: Object.keys(WAIT_NOTIFICATIONS).map((matcher) => ({
        matcher,
        hooks: [hook('notification')],
      })),
      PreToolUse: [{ matcher: '*', hooks: [hook('tool-start', true)] }],
      PostToolUse: [{ matcher: '*', hooks: [hook('tool-end', true)] }],
      // A call that ran and failed fires this instead of PostToolUse.
      PostToolUseFailure: [{ matcher: '*', hooks: [hook('tool-failure', true)] }],
      // Every call of a batch resolved: none of its prompts is still up. Async,
      // so the next model call never waits on Dash.
      ...(answersReported
        ? { PostToolBatch: [{ matcher: '', hooks: [hook('tool-batch', true)] }] }
        : {}),
      // The main turn ended on an interrupt, a denied prompt among them
      // (no Stop follows). The next prompt can be sent while it runs.
      ...(interruptsReported ? { Interrupt: [{ matcher: '', hooks: [hook('interrupt')] }] } : {}),
      PreCompact: [{ matcher: '*', hooks: [hook('compact-start', true)] }],
      PostCompact: [{ matcher: '*', hooks: [hook('compact-end', true)] }],
      StopFailure: [{ matcher: '*', hooks: [hook('stop-failure')] }],
      // Not async: on Windows the session is gone before an async one has posted.
      SessionEnd: [{ matcher: '*', hooks: [hook('session-end')] }],
      // Background subagents keep the task working after its own turn ends.
      // Synchronous, so each lands before the turn its report starts.
      SubagentStart: [{ matcher: '', hooks: [hook('subagent-start')] }],
      SubagentStop: [{ matcher: '', hooks: [hook('subagent-stop')] }],
      // An MCP elicitation turns the task to needs at once (the
      // elicitation_dialog notification waits ~6 s) and back when answered.
      // Async, so Claude Code ignores whatever the hook prints: it can
      // never answer, decline or rewrite the elicitation for the user.
      Elicitation: [
        {
          matcher: '',
          hooks: [
            hook('elicitation', true, {
              query: answersReported ? ANSWERS_REPORTED_QUERY : undefined,
            }),
          ],
        },
      ],
      // A permission prompt turns the task to needs the moment it opens; the
      // permission_prompt notification only comes ~6 s later. Async, so
      // Claude Code reads no decision from it and the user's prompt decides.
      // It doesn't fire for calls a rule or mode allows (verified live).
      PermissionRequest: [
        {
          matcher: '',
          hooks: [
            hook('permission-request', true, {
              query:
                [
                  ...(answersReported ? [ANSWERS_REPORTED_QUERY] : []),
                  ...(interruptsReported ? [INTERRUPTS_REPORTED_QUERY] : []),
                ].join('&') || undefined,
            }),
          ],
        },
      ],
      ElicitationResult: [{ matcher: '', hooks: [hook('elicitation-result', true)] }],
      // clear and compact reset the session, so a busy state from before is
      // stale. Resume isn't wired: the next UserPromptSubmit or PreToolUse
      // says busy again. The no-matcher entry fires for every source and only
      // reports the inbox, not activity.
      SessionStart: [
        { matcher: 'clear', hooks: [hook('session-start', true)] },
        { matcher: 'compact', hooks: [hook('session-start', true)] },
        { matcher: '', hooks: [inboxHook('inbox', true)] },
      ],
    },
    statusLine: { type: 'command', command: command('context') },
  };
}

/** A SessionStart hook that puts `context` in the session's conversation. */
export function taskContextHook(context: string): CommandHook {
  const hookPayload = JSON.stringify({
    hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context },
  });
  // Base64 embeds user-controlled content in a shell command safely; quote
  // escaping is fragile with content from GitHub issues and ADO work items.
  const b64 = Buffer.from(hookPayload).toString('base64');
  // macOS decodes with `base64 -D`, Linux with `base64 -d`. Windows runs hooks in
  // Git Bash or, without it, in PowerShell, so the line reads the same in both. It
  // writes bytes: PowerShell's text goes out in the console's code page, which loses
  // every character that page lacks.
  const command =
    process.platform === 'win32'
      ? `powershell.exe -NoProfile -Command "[IO.MemoryStream]::new([Convert]::FromBase64String('${b64}')).WriteTo([Console]::OpenStandardOutput())"`
      : `echo '${b64}' | base64 ${process.platform === 'darwin' ? '-D' : '-d'}`;
  return { type: 'command', command };
}

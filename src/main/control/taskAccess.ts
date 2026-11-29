import { shellQuote } from '../../shared/shellQuote';
import { callerString, type Caller } from '@main/utils/callers';
import { commandName } from './cli';
import { initializedPaths, tokenFor } from './tokens';
import type { SessionAccess } from './capabilities/appDeps';

/*
 * All of it goes in the task's `--settings` file, the one channel that reaches a
 * session the supervisor pre-spawned:
 *
 * - `env`: the caller and its token, derived (not stored) so it survives restarts,
 *   and this Dash's control folder. A session another Dash started before may
 *   still have that Dash's dashctl first on PATH; its script then reads this
 *   folder (DASH_CONTROL_DIR wins over the one it was written with), so it asks
 *   the Dash whose token the session holds.
 * - a SessionStart hook that appends dashctl's folder to `PATH` through
 *   `CLAUDE_ENV_FILE` (once per file, as it runs again on resume). The settings
 *   `env` block can't: its values are literal, so it could only replace `PATH`.
 * - allow rules for the read-only commands, as `dashctl …` and as `"<its path>" …`
 *   (the dash skill's form for a session whose PATH lacks it).
 */

/** Set by control/index.ts once capabilities register (importing the registry here would cycle). */
let readOnlyCapabilities: string[] = [];

/** The capabilities a task's session may call without a permission prompt. */
export function setReadOnlyCapabilities(names: string[]): void {
  readOnlyCapabilities = [...names];
}

/** The task's access, or null without Dash access or before the control API runs. */
export function dashSessionAccess(task: { id: string; dashAccess: boolean }): SessionAccess | null {
  const paths = initializedPaths();
  if (!task.dashAccess || !paths) return null;
  const caller: Caller = { kind: 'task', taskId: task.id };
  const exportPath = `export PATH="$PATH":${shellQuote(paths.cliBinDir)}`;
  return {
    env: {
      DASH_CALLER: callerString(caller),
      DASH_TOKEN: tokenFor(caller),
      DASH_CONTROL_DIR: paths.dir,
    },
    allow: ['dashctl', `"${paths.dashctl}"`].flatMap((cmd) =>
      readOnlyCapabilities.map((name) => `Bash(${cmd} ${commandName(name)}:*)`),
    ),
    sessionStart: [
      {
        type: 'command',
        command: `[ -n "$CLAUDE_ENV_FILE" ] && ! grep -qxF ${shellQuote(exportPath)} "$CLAUDE_ENV_FILE" 2>/dev/null && printf '%s\\n' ${shellQuote(exportPath)} >> "$CLAUDE_ENV_FILE"; exit 0`,
      },
    ],
    dashctl: paths.dashctl,
  };
}

import { shellQuote } from '@shared/shellQuote';

/**
 * A SessionStart hook that has the session run `line` before each of its Bash
 * commands, through the file Claude Code names in `CLAUDE_ENV_FILE`. Added once
 * per file, as the hook runs again on resume.
 */
export function envFileHook(line: string): { type: 'command'; command: string } {
  const quoted = shellQuote(line);
  return {
    type: 'command',
    command: `[ -n "$CLAUDE_ENV_FILE" ] && ! grep -qxF ${quoted} "$CLAUDE_ENV_FILE" 2>/dev/null && printf '%s\\n' ${quoted} >> "$CLAUDE_ENV_FILE"; exit 0`,
  };
}

/**
 * The hook that has each of the session's Bash commands source `file`, when it
 * is there. A settings `env` value would stay as it was when the job started;
 * the file is read per command.
 */
export function sourceFileHook(file: string): { type: 'command'; command: string } {
  const path = shellQuote(file);
  return envFileHook(`[ -r ${path} ] && . ${path}`);
}

/** As much of a command line as is looked at: one can be a megabyte. */
const SCAN_CHARS = 4_096;

/** Claude Code's own command line, up to its first argument: `claude …`, its binary at a path
 *  (which may hold spaces, but not start a second path or a flag), named for its version, or
 *  npm's script under Node. */
const CLAUDE_COMMAND =
  /^(?:(?:\/(?:(?! [-/]).)*\/)?(?:claude(?:\.exe)?|claude\/versions\/[^\s/]+)|(?:\/(?:(?! [-/]).)*\/)?node\s(?:.*\/)?claude-code\/cli\.\w+)(?:\s+(\S+)|\s*$)/;

/** The same on Windows, where a path that holds a space is quoted, and one a script wrote always is. */
const CLAUDE_ON_WINDOWS =
  /^(?:"[a-z]:\\[^"]*\\claude\.exe"|[a-z]:\\(?:(?! (?:[-/"]|[a-z]:\\)).)*\\claude\.exe)(?:\s+(\S+)|\s*$)/i;

/** What a Claude Code process is, by its command line. */
export type ClaudeProcessKind = 'supervisor' | 'pty-host' | 'session' | 'other';

/** A process reads `<binary> --bg-spare …` until it has set its title to `claude bg-spare …`. */
const KINDS: ReadonlyMap<string, ClaudeProcessKind> = new Map([
  ['daemon', 'supervisor'],
  ['bg-pty-host', 'pty-host'],
  ['--bg-pty-host', 'pty-host'],
  ['bg-spare', 'session'],
  ['--bg-spare', 'session'],
]);

/** What a Claude Code process is, by its command line; null when it isn't Claude Code's. */
export function claudeProcessKind(command: string | undefined): ClaudeProcessKind | null {
  const line = command?.slice(0, SCAN_CHARS) ?? '';
  const match = CLAUDE_COMMAND.exec(line) ?? CLAUDE_ON_WINDOWS.exec(line);
  return match ? (KINDS.get(match[1] ?? '') ?? 'other') : null;
}

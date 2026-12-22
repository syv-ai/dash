/** As much of a command line as is looked at: one can be a megabyte. */
const SCAN_CHARS = 4_096;

/** Claude Code's own command line, up to its first argument: `claude …`, its binary at a path
 *  (which may hold spaces, but not start a second path or a flag), named for its version, or
 *  npm's script under Node. */
const CLAUDE_COMMAND =
  /^(?:(?:\/(?:(?! [-/]).)*\/)?(?:claude(?:\.exe)?|claude\/versions\/[^\s/]+)|(?:\/(?:(?! [-/]).)*\/)?node\s(?:.*\/)?claude-code\/cli\.\w+)(?:\s+(\S+)|\s*$)/;

/** What a Claude Code process is, by its command line. */
export type ClaudeProcessKind = 'supervisor' | 'pty-host' | 'session' | 'client' | 'other';

/** A process reads `<binary> --bg-spare …` until it has set its title to `claude bg-spare …`. */
const KINDS: ReadonlyMap<string, ClaudeProcessKind> = new Map([
  ['daemon', 'supervisor'],
  ['bg-pty-host', 'pty-host'],
  ['--bg-pty-host', 'pty-host'],
  ['bg-spare', 'session'],
  ['--bg-spare', 'session'],
  ['attach', 'client'],
]);

/** The first argument of a Claude Code command line, empty when it has none; null when the
 *  command isn't Claude Code's. */
export function claudeSubcommand(command: string | undefined): string | null {
  const match = CLAUDE_COMMAND.exec(command?.slice(0, SCAN_CHARS) ?? '');
  return match ? (match[1] ?? '') : null;
}

/** What a Claude Code process is, by its command line; null when it isn't Claude Code's. */
export function claudeProcessKind(command: string | undefined): ClaudeProcessKind | null {
  const subcommand = claudeSubcommand(command);
  return subcommand === null ? null : (KINDS.get(subcommand) ?? 'other');
}

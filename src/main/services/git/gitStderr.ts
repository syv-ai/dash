/** What a failed git run said: its stderr, else the error's message. */
export function gitStderr(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { stderr?: unknown; message?: unknown };
    if (typeof e.stderr === 'string' && e.stderr) return e.stderr;
    if (typeof e.message === 'string') return e.message;
  }
  return String(error);
}

/** The progress and success lines git itself prints to stderr, which say nothing of a failure. */
const PROGRESS =
  /^(Preparing worktree|Cloning into|Updating files:|Filtering content:|Switched to|Already on|Reset branch|Previous HEAD position was|HEAD is now at|branch '.*' set up to track)(?!\w)/;

/**
 * What git's `stderr` says of a failure. `text` is every line but git's own
 * progress: LFS, ssh and hooks print the cause above git's `fatal:`. `reason`
 * is the first line of it that `mark` matches, by default one that git words
 * as a failure (a push's or fetch's refused ref, `! [rejected] …`, included).
 */
export function gitWords(
  stderr: string,
  mark = /^(fatal|error): .|^ ! \[/,
): { text: string; reason: string | null } {
  const lines = stderr.split(/\r?\n/).filter((line) => !PROGRESS.test(line));
  return {
    text: lines.join('\n').trim(),
    reason: lines.find((line) => mark.test(line)) ?? null,
  };
}

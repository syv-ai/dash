/** What a failed git run said: its stderr, else the error's message. */
export function gitStderr(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { stderr?: unknown; message?: unknown };
    if (typeof e.stderr === 'string' && e.stderr) return e.stderr;
    if (typeof e.message === 'string') return e.message;
  }
  return String(error);
}

/**
 * `stderr` from the first line that says why git failed (one `mark` matches),
 * trimmed; null without one. What git prints before it is progress or a success;
 * a push's or fetch's refused ref (`! [rejected] …`) is not: it says more than
 * the `error:` under it.
 */
export function gitReason(stderr: string, mark = /^(fatal|error): .|^ ! \[/): string | null {
  const lines = stderr.split(/\r?\n/);
  const at = lines.findIndex((line) => mark.test(line));
  return at < 0 ? null : lines.slice(at).join('\n').trim();
}

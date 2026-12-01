/** How to start cmd.exe on one command line; spawn it with `windowsVerbatimArguments`. */
export interface CmdExe {
  file: string;
  args: string[];
}

/**
 * cmd.exe running `line` as written. `/s /c "…"` makes cmd strip only the
 * outer quotes; Node's own quoting would escape the line's inner quotes.
 * `/d` skips the AutoRun commands a user's registry may hold.
 */
export function cmdExe(line: string): CmdExe {
  return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`] };
}

/** One word of a cmd.exe line, quoted for the spaces a path may hold (a Windows path can't hold `"`). */
export function cmdWord(word: string): string {
  return `"${word}"`;
}

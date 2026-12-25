/**
 * What of an error leaves Dash. An error's message can hold anything (a path,
 * a branch, what a person typed, a program's output), so no field here has it.
 */
export interface ErrorParts {
  /** The error's class. */
  name: string;
  /** Its code (`EPERM`, `SQLITE_BUSY`), or a program's exit code. */
  code?: string;
  /** The version of the `gh` that couldn't read Dash's call (forge's `GhCallError`). */
  ghVersion?: string;
  /** Its stack's lines, without the header that repeats the message. Main sends
   *  only those in Dash's own code, rebuilt (`exceptionReport.ts`). */
  frames: string[];
  cause?: ErrorParts;
}

/** A renderer error for PostHog error tracking; `source` is where it was caught (`toast`, `boot.projects`). */
export interface RendererErrorReport extends ErrorParts {
  source: string;
}

export const ERROR_NAME = /^[A-Za-z_$][\w$]{0,63}$/;
export const ERROR_CODE = /^(?:[A-Za-z][A-Za-z0-9_]{1,47}|-?\d{1,10})$/;
export const GH_VERSION = /^(?:\d{1,5}(?:\.\d{1,5}){2}|unknown)$/;
export const FRAME_LINE = /^\s+at .{1,1000}$/;
export const MAX_FRAMES = 50;
/** How many errors deep a report goes: the error, its cause, and so on. */
const MAX_DEPTH = 4;

/** The parts of `error` that may leave Dash. */
export function errorParts(error: unknown, depth = 1): ErrorParts {
  if (!(error instanceof Error)) return { name: 'Error', frames: [] };
  const { name, code, ghVersion, cause } = error as Partial<
    Record<'name' | 'code' | 'ghVersion' | 'cause', unknown>
  >;
  const codeText = typeof code === 'string' || Number.isInteger(code) ? String(code) : '';
  return {
    name: typeof name === 'string' && ERROR_NAME.test(name) ? name : 'Error',
    ...(ERROR_CODE.test(codeText) ? { code: codeText } : {}),
    ...(typeof ghVersion === 'string' && GH_VERSION.test(ghVersion) ? { ghVersion } : {}),
    frames: frameLines(error),
    ...(cause instanceof Error && depth < MAX_DEPTH ? { cause: errorParts(cause, depth + 1) } : {}),
  };
}

/**
 * The stack's frames: its last unbroken run of them, and only where a frame
 * follows the header at once, as a message can hold lines that read as frames
 * (the stack a git hook printed). None when the message isn't in the stack to
 * tell them from, as when it was reworded, unless the stack was made without
 * one (its first line is the class alone).
 */
function frameLines({ stack = '', message }: Error): string[] {
  const header = `: ${message}`;
  const at = message ? stack.indexOf(header) : -1;
  const start = at < 0 ? /^[\w$]+(?=\n)/.exec(stack)?.[0].length : at + header.length;
  if (start === undefined) return [];
  const [rest, ...lines] = stack.slice(start).trimEnd().split('\n');
  if (rest !== '' || !FRAME_LINE.test(lines[0] ?? '')) return [];
  const lastWords = lines.map((line) => FRAME_LINE.test(line)).lastIndexOf(false);
  return lines.slice(lastWords + 1).slice(0, MAX_FRAMES);
}

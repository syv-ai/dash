import { stripVTControlCharacters } from 'util';

/** A line that opens as the failure itself: `error: …`, `npm error …`, `TypeError: …`. */
const IS_FAILURE = /^(?:(?:npm )?(?:error|fatal)\b|npm ERR!|[\w.]*Error:)/i;
const NAMES_FAILURE =
  /error|fatal|fail|denied|refused|cannot|can't|could ?n[o']t|not found|no such/i;
const NO_FAILURE = /\b(?:0|no) errors?\b|\bwarn(?:ing)?\b/i;

/** The one line of a tool's output a toast shows: the first that opens as a failure, else the
 *  first that names one, as progress is often printed above it, else the first with any text;
 *  a warning only where there is nothing else; '' for none. */
export function failureLine(output: string): string {
  const lines = stripVTControlCharacters(output)
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const said = lines.filter((line) => !NO_FAILURE.test(line));
  return (
    said.find((line) => IS_FAILURE.test(line)) ??
    said.find((line) => NAMES_FAILURE.test(line)) ??
    said[0] ??
    lines[0] ??
    ''
  );
}

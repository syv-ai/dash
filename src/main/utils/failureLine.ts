import { stripVTControlCharacters } from 'util';

const NAMES_FAILURE =
  /error|fatal|fail|denied|refused|cannot|can't|could ?n[o']t|not found|no such/i;

/** The one line of a tool's output a toast shows: the first that names a failure, as progress is
 *  often printed above it, else the first with any text; '' for none. */
export function failureLine(output: string): string {
  const lines = stripVTControlCharacters(output)
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.find((line) => NAMES_FAILURE.test(line)) ?? lines[0] ?? '';
}

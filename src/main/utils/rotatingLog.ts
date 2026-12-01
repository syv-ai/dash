import * as fs from 'fs';

/**
 * Append `text` to `file`, first renaming it over `rotatedFile` once it has
 * passed `maxBytes`: a local JSONL log keeps at most two files. Sync, as each
 * append is one small line; throws, so the caller decides how a failure reads.
 */
export function appendRotating(
  file: string,
  rotatedFile: string,
  maxBytes: number,
  text: string,
): void {
  const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  if (size > maxBytes) fs.renameSync(file, rotatedFile);
  fs.appendFileSync(file, text);
}

import { execFile } from 'child_process';
import { realpath, stat } from 'fs/promises';
import { promisify } from 'util';
import { caught } from '@shared/caught';
import { findOnPath } from '@main/utils/findOnPath';

const execFileAsync = promisify(execFile);

/** Short, as the failure of the call that asks waits for it. */
const TIMEOUT_MS = 5_000;

const UNKNOWN = 'unknown';

/** What the last gh asked said, and which file that was: joined while in flight, and asked
 *  again once PATH leads to another file or a rewritten one, as an update leaves it. */
let held: { file: string; version: Promise<string> } | null = null;

async function askGhVersion(): Promise<string> {
  const { stdout } = await execFileAsync('gh', ['--version'], { timeout: TIMEOUT_MS });
  return /^gh version (\d{1,5}(?:\.\d{1,5}){2})(?!\d)/.exec(stdout)?.[1] ?? UNKNOWN;
}

/** The numbers of the version of the `gh` on Dash's PATH (`2.106.0`), `unknown` when it doesn't say. */
export async function getGhVersion(): Promise<string> {
  try {
    const found = findOnPath('gh');
    if (!found) return UNKNOWN;
    const real = await realpath(found);
    const file = `${real}:${(await stat(real)).mtimeMs}`;
    if (held?.file !== file) held = { file, version: askGhVersion() };
    return await held.version;
  } catch (err) {
    caught('ghVersion.read', err);
    held = null;
    return UNKNOWN;
  }
}

import { execFile } from 'child_process';
import { promisify } from 'util';
import { caught } from '@shared/caught';

const execFileAsync = promisify(execFile);

/** Short, as the failure of the call that asks waits for it. */
const TIMEOUT_MS = 5_000;

const UNKNOWN = 'unknown';

/**
 * The numbers of the version of the `gh` that runs in `cwd` (`2.106.0`), `unknown`
 * when it doesn't say. Asked each time: a version manager picks the gh by the
 * folder it runs in, and any gh can be updated while Dash runs.
 */
export async function getGhVersion(cwd: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('gh', ['--version'], { cwd, timeout: TIMEOUT_MS });
    return /^gh version (\d{1,5}(?:\.\d{1,5}){2})(?!\d)/.exec(stdout)?.[1] ?? UNKNOWN;
  } catch (err) {
    caught('ghVersion.read', err);
    return UNKNOWN;
  }
}

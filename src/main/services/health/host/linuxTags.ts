/**
 * Which task each process carries in the environment it started with, on Linux. An environment
 * holds credentials, so nothing but the tag is kept: neither a log nor an error report can get at
 * the rest.
 */
import { readFile } from 'fs/promises';
import { TASK_TAG, taskOfTag } from '@main/utils/taskTag';
import type { ProcessTags } from '../taskOwnership';

/** The task a Linux `environ` names: its variables end in a NUL each. Only the values it asks for
 *  become strings: a piece cut out of a string keeps the whole of it, secrets included, in memory. */
export function taskOfEnviron(environ: Buffer, userData: string): string | null {
  const valueOf = (name: string): string | undefined => {
    const key = `${name}=`;
    let at = environ.indexOf(key);
    while (at > 0 && environ[at - 1] !== 0) at = environ.indexOf(key, at + 1);
    if (at === -1) return undefined;
    const end = environ.indexOf(0, at);
    return environ.toString('utf8', at + key.length, end === -1 ? environ.length : end);
  };
  const tag = valueOf(TASK_TAG);
  if (tag !== undefined) return taskOfTag(userData, tag);
  // As TAGS_PERL reads one from before 0.44.0.
  const caller = valueOf('DASH_CALLER');
  return caller?.startsWith('task:') && valueOf('DASH_CONTROL_DIR')?.startsWith(`${userData}/`)
    ? caller.slice('task:'.length)
    : null;
}

/** A process that ended, or another user's. */
const UNREADABLE: ReadonlySet<unknown> = new Set(['ENOENT', 'ESRCH', 'EACCES', 'EPERM']);

export async function readLinuxTags(
  pids: ReadonlySet<number>,
  userData: string,
): Promise<ProcessTags> {
  const taskOf = new Map<number, string>();
  for (const pid of pids) {
    try {
      const taskId = taskOfEnviron(await readFile(`/proc/${pid}/environ`), userData);
      if (taskId) taskOf.set(pid, taskId);
    } catch (err) {
      if (!UNREADABLE.has((err as NodeJS.ErrnoException).code)) throw err;
    }
  }
  return { taskOf, hidden: new Set() };
}

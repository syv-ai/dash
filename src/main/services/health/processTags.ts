/**
 * Which task each process carries in the environment it started with. An environment holds
 * credentials, so on macOS a child process reads them and prints pids and tags alone, and on Linux
 * nothing but the tag is kept: neither a log nor an error report can get at the rest.
 */
import { execFile } from 'child_process';
import { readFile } from 'fs/promises';
import { promisify } from 'util';
import { dashTagId, TASK_TAG, taskOfTag } from '@main/utils/taskTag';
import { stillRunning, SYSTEM_PERL, type ProcRow } from './processTree';
import type { ProcessTags } from './taskOwnership';

const execFileAsync = promisify(execFile);

const READ_TIMEOUT_MS = 5_000;

export const NO_TAGS: ProcessTags = { taskOf: new Map(), hidden: new Set() };

/** What `tags`, read while `before` ran, still say of `now`: a process keeps the environment it
 *  started with, so an answer holds as long as its process and no longer. */
export function tagsStillOf(
  { taskOf, hidden }: ProcessTags,
  before: readonly ProcRow[],
  now: readonly ProcRow[],
): ProcessTags {
  const same = new Set(stillRunning(before, now).map((r) => r.pid));
  return {
    taskOf: new Map([...taskOf].filter(([pid]) => same.has(pid))),
    hidden: new Set([...hidden].filter((pid) => same.has(pid))),
  };
}

/**
 * Prints `<pid> <tag>` for each process that carries one, and `<pid> -` for one whose environment
 * `ps` doesn't show: its line is the one it has in a listing without them. Its arguments: this
 * Dash's tag id, its data folder, then the `ps` to run.
 *
 * The environment follows the arguments on a line, so the last match is the environment's. A tag
 * in the arguments alone (`env DASH_TASK=… cmd`) is taken where the environment is hidden: that
 * process was started for the task all the same.
 *
 * A process from before 0.44.0 has no tag. Its session's `DASH_CALLER` says the same where its
 * `DASH_CONTROL_DIR` is this Dash's. Goes a few releases after 0.44.0.
 */
export const TAGS_PERL = [
  'my ($dash, $data, $ps) = @ARGV;',
  "my @what = ('-ax', '-o', 'pid=,command=');",
  "open(STDERR, '>', '/dev/null');",
  "open(my $bare, '-|', $ps, '-ww', @what) or exit 1;",
  "open(my $list, '-|', $ps, '-Eww', @what) or exit 1;",
  'my %bare = map { /^\\s*(\\d+)\\s/ ? ($1 => $_) : () } <$bare>;',
  'while (my $line = <$list>) {',
  '  my ($pid) = $line =~ /^\\s*(\\d+)\\s/ or next;',
  `  my @tags = $line =~ /\\s${TASK_TAG}=([0-9a-f]{12}\\.[A-Za-z0-9_-]{1,128})(?=\\s|$)/g;`,
  '  my @callers = $line =~ /\\sDASH_CALLER=task:([A-Za-z0-9_-]{1,128})(?=\\s|$)/g;',
  '  if (@tags) { print "$pid $tags[-1]\\n" }',
  '  elsif (@callers && index($line, " DASH_CONTROL_DIR=$data/") >= 0) { print "$pid $dash.$callers[-1]\\n" }',
  '  elsif (($bare{$pid} // "") eq $line) { print "$pid -\\n" }',
  '}',
  'close($bare) && close($list) or exit 1;',
].join('\n');

/** Parse TAGS_PERL's lines for `pids`; anything else is skipped. */
function parseTags(stdout: string, pids: ReadonlySet<number>, userData: string): ProcessTags {
  const taskOf = new Map<number, string>();
  const hidden = new Set<number>();
  for (const line of stdout.split('\n')) {
    const [first, tag] = line.split(' ');
    const pid = Number(first);
    if (!tag || !pids.has(pid)) continue;
    const taskId = taskOfTag(userData, tag);
    if (tag === '-') hidden.add(pid);
    else if (taskId) taskOf.set(pid, taskId);
  }
  return { taskOf, hidden };
}

/** @internal `ps` is a parameter for the test of what comes through. */
export async function readDarwinTags(
  pids: ReadonlySet<number>,
  userData: string,
  ps = '/bin/ps',
): Promise<ProcessTags> {
  // All of them, as asking for a few saves little and a listing of many pids can be too long.
  const { stdout } = await execFileAsync(
    SYSTEM_PERL,
    ['-e', TAGS_PERL, dashTagId(userData), userData, ps],
    { timeout: READ_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
  );
  return parseTags(String(stdout), pids, userData);
}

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

async function readLinuxTags(pids: ReadonlySet<number>, userData: string): Promise<ProcessTags> {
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

/** What `pids` carry. Rejects when it can't be read; an error holds no environment. Windows has no
 *  process list in Dash, so no pids to ask for. */
export function readProcessTags(pids: ReadonlySet<number>, userData: string): Promise<ProcessTags> {
  if (pids.size === 0) return Promise.resolve(NO_TAGS);
  return process.platform === 'darwin'
    ? readDarwinTags(pids, userData)
    : readLinuxTags(pids, userData);
}

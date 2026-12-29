/**
 * Which task each process carries in the environment it started with, on macOS. An environment
 * holds credentials, so a child process reads them and prints pids and tags alone: neither a log
 * nor an error report can get at the rest.
 */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { dashTagId, TASK_TAG, taskOfTag } from '@main/utils/taskTag';
import type { ProcessTags } from '../taskOwnership';
import { SYSTEM_PERL } from './perl';

const execFileAsync = promisify(execFile);

const READ_TIMEOUT_MS = 5_000;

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

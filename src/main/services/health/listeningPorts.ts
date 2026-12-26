/** The TCP ports processes listen on. On demand: a read costs the system more than a `ps`. */
import { execFile } from 'child_process';
import { promisify } from 'util';
import { caught } from '@shared/caught';

const execFileAsync = promisify(execFile);

const READ_TIMEOUT_MS = 5_000;

export type PortsByPid = ReadonlyMap<number, readonly number[]>;

function collect(found: Iterable<readonly [pid: number, address: string]>): PortsByPid {
  const ports = new Map<number, number[]>();
  for (const [pid, address] of found) {
    const port = Number(address.slice(address.lastIndexOf(':') + 1));
    if (!Number.isInteger(port) || port <= 0) continue;
    const known = ports.get(pid);
    // One line per address family.
    if (!known) ports.set(pid, [port]);
    else if (!known.includes(port)) known.push(port);
  }
  return ports;
}

/** Parse `lsof -Fpn`: a process's `p<pid>`, then an `n<address>` for each socket, among fields
 *  that aren't asked for. */
export function parseLsof(stdout: string): PortsByPid {
  const found: [number, string][] = [];
  let pid = 0;
  for (const line of stdout.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n')) found.push([pid, line.slice(1)]);
  }
  return collect(found);
}

/** Parse `ss -ltnpH`, whose last column names every process that holds the socket. */
export function parseSs(stdout: string): PortsByPid {
  return collect(
    stdout.split('\n').flatMap((line) => {
      const address = line.trim().split(/\s+/)[3];
      if (!address) return [];
      return [...line.matchAll(/\bpid=(\d+)/g)].map((m) => [Number(m[1]), address] as const);
    }),
  );
}

async function run(file: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(file, args, {
      timeout: READ_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    });
    return String(stdout);
  } catch (err) {
    const { code, stdout } = err as { code?: unknown; stdout?: string };
    // lsof exits 1 when one of the pids has ended, and still prints the others, or when none
    // listens. For ss that is a failure.
    if (file === 'lsof' && code === 1) return stdout ?? '';
    throw err;
  }
}

/** What each of `pids` listens on; nothing where it can't be read. */
export async function readListeningPorts(pids: ReadonlySet<number>): Promise<PortsByPid> {
  if (pids.size === 0) return new Map();
  try {
    if (process.platform === 'linux') return parseSs(await run('ss', ['-ltnpH']));
    const asked = ['-a', '-p', [...pids].join(',')];
    return parseLsof(await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn', ...asked]));
  } catch (err) {
    caught('systemHealth.ports', err, 'the listening ports were not read');
    return new Map();
  }
}

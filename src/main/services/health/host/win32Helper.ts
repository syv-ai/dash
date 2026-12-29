/**
 * The Windows process list: a PowerShell that answers each line it is asked. Windows has no program
 * that prints parents, start times and command lines. It stays for the asks that come
 * close together (an open popover, an ending under way), as starting one costs ten listings, and goes
 * once nobody asks, as it holds over 100 MB. It ends when its input does, so it can't outlive Dash.
 */
import { spawn } from 'child_process';
import path from 'path';
import type { Writable } from 'stream';
import { ExpectedError } from '@shared/caught';
import { UnfinishedProcessList } from './types';

/** Cmdlets and methods of core types only: a managed machine's Constrained Language Mode refuses
 *  the rest, as it does the encoding, without which only letters beyond ASCII are lost.
 *
 *  A line is a number, for every process, or a number and pids, for whether each has a window. The
 *  query has a limit of its own, past Dash's: one that hangs would outlive Dash. */
export const LIST_SCRIPT = `
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }
$properties = 'ProcessId','ParentProcessId','CreationDate','PrivatePageCount','WorkingSetSize','CommandLine'
foreach ($ask in $input) {
  $id, $asked = $ask -split ' ', 2
  if ($asked) {
    Get-Process -Id ($asked -split ',') -ErrorAction SilentlyContinue | ForEach-Object {
      "$($_.Id)\`t$([int]($_.MainWindowHandle -ne 0))"
    }
  } else {
    Get-CimInstance Win32_Process -Property $properties -OperationTimeoutSec 12 | ForEach-Object {
      if ($_.CreationDate -and $_.ProcessId -ne $PID) {
        "$($_.ProcessId)\`t$($_.ParentProcessId)\`t$($_.CreationDate.ToFileTimeUtc())\`t$($_.PrivatePageCount)\`t$($_.WorkingSetSize)\`t$($_.CommandLine -replace '[\\r\\n\\t]', ' ')"
      }
    }
  }
  "END $id"
}`;

/** By its path, so that nothing of that name on PATH runs in its place. */
const powershell = (): string =>
  path.win32.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  );

const ARGS = ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', LIST_SCRIPT];

interface Ask {
  end: string;
  resolve: (lines: string[]) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface Running {
  stdin: Writable;
  kill: () => void;
  asks: Ask[];
}

/** Asks one helper at a time; `command` is a parameter for the tests. */
export class ListHelper {
  private running: Running | null = null;
  private asked = 0;
  private idle: NodeJS.Timeout | undefined;

  constructor(
    private readonly command: () => { file: string; args: string[] } = () => ({
      file: powershell(),
      args: ARGS,
    }),
    private readonly limits = { answerMs: 10_000, idleMs: 15_000 },
  ) {}

  /** The lines of a listing made after this call, or of what has a window among `pids`. */
  ask(pids?: Iterable<number>): Promise<string[]> {
    clearTimeout(this.idle);
    const helper = (this.running ??= this.start());
    const id = (this.asked += 1);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        helper.kill();
        this.fail(
          helper,
          new UnfinishedProcessList('PowerShell took too long to list the processes'),
        );
      }, this.limits.answerMs);
      helper.asks.push({ end: `END ${id}`, resolve, reject, timer });
      helper.stdin.write(`${pids ? `${id} ${[...pids].join(',')}` : id}\n`);
    });
  }

  private start(): Running {
    const { file, args } = this.command();
    const child = spawn(file, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    const helper: Running = { stdin: child.stdin, kill: () => child.kill(), asks: [] };
    let lines: string[] = [];
    let rest = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const [first = '', ...more] = chunk.split('\n');
      if (more.length === 0) {
        rest += first;
        return;
      }
      const whole = [rest + first, ...more.slice(0, -1)];
      rest = more.at(-1)!;
      for (const line of whole) {
        const text = line.trimEnd();
        if (text !== helper.asks[0]?.end) {
          lines.push(text);
          continue;
        }
        const { resolve, timer } = helper.asks.shift()!;
        clearTimeout(timer);
        resolve(lines);
        lines = [];
      }
      if (helper.asks.length === 0) this.endWhenIdle(helper);
    });
    // Its exit says the same.
    child.stdin.on('error', () => {});
    child.on('error', () => this.fail(helper, new ExpectedError('PowerShell did not start')));
    child.on('exit', () =>
      this.fail(
        helper,
        lines.length > 0
          ? new UnfinishedProcessList('PowerShell ended in its answer')
          : new ExpectedError('PowerShell ended before it had answered'),
      ),
    );
    return helper;
  }

  private endWhenIdle(helper: Running): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.running === helper) this.running = null;
      helper.stdin.end();
    }, this.limits.idleMs);
    this.idle.unref();
  }

  private fail(helper: Running, why: ExpectedError): void {
    if (this.running === helper) this.running = null;
    for (const { reject, timer } of helper.asks.splice(0)) {
      clearTimeout(timer);
      reject(why);
    }
  }
}

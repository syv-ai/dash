import * as fs from 'fs';
import { join } from 'path';
import type { WebContents } from 'electron';
import { sendTo } from '@main/utils/broadcast';
import { caught } from '@shared/caught';
import type { DetectStrategy } from '@shared/cloneMethods';
import { scaffoldPtyId } from '@shared/ptyIds';

/**
 * Given the directory listing before and after a generator ran, return the
 * single newly-created entry name, or null when there is no unambiguous new
 * folder (zero new, or more than one new — caller falls back to a folder picker).
 */
export function detectCreatedFolder(before: string[], after: string[]): string | null {
  const beforeSet = new Set(before);
  const added = after.filter((entry) => !beforeSet.has(entry));
  return added.length === 1 ? added[0]! : null;
}

function listDir(dir: string): string[] {
  try {
    return fs.readdirSync(dir);
  } catch {
    return [];
  }
}

/** The folder a generator made, by its strategy; null when it failed or made no one folder. */
export function scaffoldResultPath(
  run: { detect: DetectStrategy; dest: string | null; cwd: string; before: string[] },
  exitCode: number,
): string | null {
  if (exitCode !== 0) return null;
  if (run.detect === 'dest') return run.dest && fs.existsSync(run.dest) ? run.dest : null;
  const created = detectCreatedFolder(run.before, listDir(run.cwd));
  return created ? join(run.cwd, created) : null;
}

export interface StartScaffoldArgs {
  sessionId: string;
  command: string[]; // [file, ...args]
  cwd: string;
  detect: DetectStrategy;
  dest: string | null;
  cols: number;
  rows: number;
}

/** What runs the generator: a PTY the window owns (the session package's `startCommandPty`). */
export interface ScaffoldDeps {
  startPty(options: {
    id: string;
    command: string;
    args: string[];
    cwd: string;
    cols: number;
    rows: number;
    owner: WebContents;
    onExit(info: { exitCode: number }, owner: WebContents | null): void;
  }): Promise<unknown>;
}

/**
 * Run a template's generator for `owner`: its output on the PTY stream
 * (`pty:data:<scaffoldPtyId>`), then `scaffold:exit` with the folder it made.
 * A PTY that can't start (node-pty failed to load) says why there, and exits 1.
 */
export async function startScaffold(
  args: StartScaffoldArgs,
  owner: WebContents,
  deps: ScaffoldDeps,
): Promise<void> {
  const { sessionId, command, cwd, detect, dest } = args;
  const id = scaffoldPtyId(sessionId);
  if (!fs.existsSync(cwd)) fs.mkdirSync(cwd, { recursive: true });
  const before = detect === 'diff' ? listDir(cwd) : [];
  const [file, ...rest] = command;
  try {
    await deps.startPty({
      id,
      command: file!,
      args: rest,
      cwd,
      cols: args.cols,
      rows: args.rows,
      owner,
      onExit: ({ exitCode }, to) => {
        const resultPath = scaffoldResultPath({ detect, dest, cwd, before }, exitCode);
        if (to) sendTo(to, 'scaffold:exit', { sessionId, exitCode, resultPath });
      },
    });
  } catch (err) {
    caught('scaffoldRun.start', err);
    sendTo(owner, `pty:data:${id}`, `\r\nFailed to start the generator: ${String(err)}\r\n`);
    sendTo(owner, 'scaffold:exit', { sessionId, exitCode: 1, resultPath: null });
  }
}

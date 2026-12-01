import { execFile, spawn } from 'child_process';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { basename, join } from 'path';
import { promisify } from 'util';
import { cmdExe, cmdWord } from '@main/utils/cmdExe';
import { IpcError } from '@main/utils/errors';
import { findOnPath } from '@main/utils/findOnPath';

const execFileAsync = promisify(execFile);

/** An IDE Dash can open a folder in, as Settings lists it. */
export interface IdeChoice {
  id: string;
  label: string;
}

/** The user's own launcher for "Open in IDE"; `{path}` in an arg is the folder, else it goes last. */
export interface CustomIde {
  path: string;
  args: string[];
}

// Ordered by auto-detect preference. Launching via the CLI bundled inside the
// .app avoids relying on the user having run VS Code's "Install 'code' command
// in PATH" (or equivalents), which is the #1 reason "Open in IDE" silently fails.
interface IdeRegistryEntry extends IdeChoice {
  macAppNames: string[]; // .app bundle basenames to look for
  macCliInBundle: string; // path to CLI inside the .app bundle
  pathCommand: string; // command expected on PATH on Linux/Windows
  newWindowArgs: string[];
}

const IDE_REGISTRY: IdeRegistryEntry[] = [
  {
    id: 'cursor',
    label: 'Cursor',
    macAppNames: ['Cursor.app'],
    macCliInBundle: 'Contents/Resources/app/bin/cursor',
    pathCommand: 'cursor',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'vscode',
    label: 'VS Code',
    macAppNames: ['Visual Studio Code.app', 'Visual Studio Code - Insiders.app'],
    macCliInBundle: 'Contents/Resources/app/bin/code',
    pathCommand: 'code',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    macAppNames: ['Windsurf.app'],
    macCliInBundle: 'Contents/Resources/app/bin/windsurf',
    pathCommand: 'windsurf',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    macAppNames: ['Antigravity.app'],
    macCliInBundle: 'Contents/Resources/app/bin/antigravity',
    pathCommand: 'antigravity',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'zed',
    label: 'Zed',
    macAppNames: ['Zed.app', 'Zed Preview.app'],
    macCliInBundle: 'Contents/MacOS/cli',
    pathCommand: 'zed',
    newWindowArgs: ['--new'],
  },
];

interface DetectedIde {
  entry: IdeRegistryEntry;
  launcher: string;
}

function launcherOf(entry: IdeRegistryEntry): string | null {
  if (process.platform !== 'darwin') return findOnPath(entry.pathCommand);
  for (const root of ['/Applications', join(homedir(), 'Applications')]) {
    for (const appName of entry.macAppNames) {
      const candidate = join(root, appName, entry.macCliInBundle);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// Not cached: detection only reads the file system, and an install or
// uninstall takes effect without a restart.
function detectIdes(): DetectedIde[] {
  return IDE_REGISTRY.flatMap((entry) => {
    const launcher = launcherOf(entry);
    return launcher ? [{ entry, launcher }] : [];
  });
}

/** The IDEs installed on this machine, in auto-detect preference order. */
export function availableIdes(): IdeChoice[] {
  return detectIdes().map(({ entry: { id, label } }) => ({ id, label }));
}

interface Runnable {
  file: string;
  args: string[];
  windowsVerbatimArguments: boolean;
}

/** Node won't run a `.cmd` launcher without a shell, so Windows goes through cmd.exe. */
function runnable(command: string, args: string[]): Runnable {
  if (process.platform !== 'win32') return { file: command, args, windowsVerbatimArguments: false };
  const { file, args: cmdArgs } = cmdExe([command, ...args].map(cmdWord).join(' '));
  return { file, args: cmdArgs, windowsVerbatimArguments: true };
}

/**
 * Open a folder in an IDE: `ide` is a registry id, `'auto'` or absent for the
 * first one installed, or `'custom'` for `custom`. Throws an `IpcError` when
 * the folder or the IDE isn't there.
 */
export async function openInIde(
  folderPath: string,
  ide?: string,
  custom?: CustomIde,
): Promise<void> {
  if (!existsSync(folderPath)) throw new IpcError(`Path not found: ${folderPath}`, 'NOT_FOUND');

  if (ide === 'custom') {
    if (!custom?.path) throw new IpcError('No custom IDE configured', 'VALIDATION');
    if (!existsSync(custom.path)) {
      throw new IpcError(`Custom IDE not found: ${custom.path}`, 'NOT_FOUND');
    }
    // execFile, never a shell: the args are the user's own text, and a shell
    // would make them injectable.
    const substituted = custom.args.map((a) => a.replace('{path}', folderPath));
    const finalArgs = custom.args.some((a) => a.includes('{path}'))
      ? substituted
      : [...substituted, folderPath];
    await execFileAsync(custom.path, finalArgs);
    return;
  }

  const detected = detectIdes();
  if (detected.length === 0) {
    throw new IpcError('No supported IDE found on this machine', 'UNAVAILABLE');
  }
  const target = ide && ide !== 'auto' ? detected.find((d) => d.entry.id === ide) : detected[0];
  if (!target) {
    const label = IDE_REGISTRY.find((e) => e.id === ide)?.label ?? ide;
    throw new IpcError(
      `${label} is not installed or its launcher could not be found`,
      'UNAVAILABLE',
    );
  }
  const { file, args, windowsVerbatimArguments } = runnable(target.launcher, [
    ...target.entry.newWindowArgs,
    folderPath,
  ]);
  await execFileAsync(file, args, { windowsVerbatimArguments });
}

/** Windows' stand-in for a shell's word splitting: plain and quoted words. */
function commandWords(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

/** How to start an editor: the program and its leading args, and the name that says whether it takes `-g`. */
interface EditorCommand {
  command: string;
  args: string[];
  name: string;
}

/**
 * `$VISUAL` or `$EDITOR` as git runs it: a value naming a program (a path
 * with a space included) runs whole; else, on POSIX, `sh` runs it as a
 * command line with the file as its arguments, so `code --wait` and quoting
 * work as in a terminal.
 */
function fromEnv(value: string): EditorCommand | null {
  if (existsSync(value) || findOnPath(value)) return { command: value, args: [], name: value };
  if (process.platform === 'win32') {
    const [command, ...args] = commandWords(value);
    return command ? { command, args, name: command } : null;
  }
  const name = commandWords(value)[0];
  return name ? { command: '/bin/sh', args: ['-c', `${value} "$@"`, value], name } : null;
}

// They need a terminal, and a GUI spawn gives them none.
const TERMINAL_EDITORS = new Set([
  'vi',
  'vim',
  'nvim',
  'nano',
  'emacs',
  'micro',
  'hx',
  'kak',
  'ed',
]);

function isTerminalEditor(name: string): boolean {
  return TERMINAL_EDITORS.has(
    basename(name)
      .replace(/\.exe$/i, '')
      .toLowerCase(),
  );
}

/**
 * The editor: `$VISUAL`, then `$EDITOR`, each skipped when it is a terminal
 * editor, then the first of Cursor, VS Code and Zed on PATH, then the
 * system opener.
 */
function editorCommand(): EditorCommand {
  for (const key of ['VISUAL', 'EDITOR']) {
    const value = process.env[key]?.trim();
    const editor = value ? fromEnv(value) : null;
    if (editor && !isTerminalEditor(editor.name)) return editor;
  }
  for (const program of ['cursor', 'code', 'zed']) {
    const found = findOnPath(program);
    if (found) return { command: found, args: [], name: found };
  }
  const opener = (command: string, args: string[] = []) => ({ command, args, name: command });
  if (process.platform === 'darwin') return opener('open');
  // The empty title keeps `start` from taking the path for a window title.
  if (process.platform === 'win32') return opener('start', ['']);
  return opener('xdg-open');
}

const GOTO_EDITOR = /(^|[\\/])(cursor|code|zed)(\.cmd|\.exe)?$/i;

/** How long a launched editor has to fail before Dash takes it as running. */
const LAUNCH_GRACE_MS = 1500;

/**
 * Start the editor, detached, and resolve when it exits cleanly or is still
 * running after the grace: `$VISUAL` is by convention a command that waits
 * for the file to close (`--wait`). An exit with a failure inside the grace
 * rejects.
 */
function launch(command: string, args: string[]): Promise<void> {
  const { file, args: argv, windowsVerbatimArguments } = runnable(command, args);
  return new Promise((resolve, reject) => {
    const child = spawn(file, argv, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      windowsVerbatimArguments,
    });
    const settle = (done: () => void): void => {
      clearTimeout(grace);
      child.removeAllListeners();
      child.unref();
      done();
    };
    const grace = setTimeout(() => settle(resolve), LAUNCH_GRACE_MS);
    child.once('error', (error) =>
      settle(() =>
        reject(new IpcError(`Couldn't start ${command}: ${error.message}`, 'UNAVAILABLE')),
      ),
    );
    child.once('exit', (code, signal) =>
      settle(() =>
        code === 0
          ? resolve()
          : reject(new IpcError(`${command} exited with ${code ?? signal}`, 'UNAVAILABLE')),
      ),
    );
  });
}

/**
 * Open a file in the user's editor, at `line` and `col` where the editor
 * takes a location (`-g file:line:col`). Throws an `IpcError` when the file
 * isn't there or the editor fails to start.
 */
export async function openInEditor(file: string, line?: number, col?: number): Promise<void> {
  if (!existsSync(file)) throw new IpcError(`File not found: ${file}`, 'NOT_FOUND');
  const { command, args, name } = editorCommand();
  if (GOTO_EDITOR.test(name)) {
    const at = line == null ? '' : col == null ? `:${line}` : `:${line}:${col}`;
    await launch(command, [...args, '-g', `${file}${at}`]);
  } else {
    await launch(command, [...args, file]);
  }
}

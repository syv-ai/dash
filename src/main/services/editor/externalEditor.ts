import { execFile, spawn } from 'child_process';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { promisify } from 'util';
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

/** Node won't run a `.cmd` launcher without a shell, so Windows goes through cmd.exe. */
function viaShellOnWindows(command: string, args: string[]): [string, string[]] {
  return process.platform === 'win32' ? ['cmd.exe', ['/c', command, ...args]] : [command, args];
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
  await execFileAsync(
    ...viaShellOnWindows(target.launcher, [...target.entry.newWindowArgs, folderPath]),
  );
}

/** A command line split into words the way a shell would for plain and quoted words. */
function commandWords(line: string): string[] {
  return [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

/**
 * The editor's command line as words: `$VISUAL`, then `$EDITOR` (each a
 * command line, as git runs it: `code --wait`), then the first of Cursor, VS
 * Code and Zed on PATH, then the system opener.
 */
function editorCommand(): string[] {
  for (const name of ['VISUAL', 'EDITOR']) {
    const words = commandWords(process.env[name] ?? '');
    if (words.length > 0) return words;
  }
  for (const name of ['cursor', 'code', 'zed']) {
    const found = findOnPath(name);
    if (found) return [found];
  }
  if (process.platform === 'darwin') return ['open'];
  // The empty title keeps `start` from taking the path for a window title.
  if (process.platform === 'win32') return ['start', ''];
  return ['xdg-open'];
}

const GOTO_EDITOR = /(^|[\\/])(cursor|code|zed)(\.cmd|\.exe)?$/i;

/**
 * Start the editor and resolve once it runs, not when it exits: `$VISUAL` is
 * by convention a command that waits for the file to close (`--wait`).
 */
function launch(command: string, args: string[]): Promise<void> {
  const [file, argv] = viaShellOnWindows(command, args);
  return new Promise((resolve, reject) => {
    const child = spawn(file, argv, { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

/**
 * Open a file in the user's editor, at `line` and `col` where the editor
 * takes a location (`-g file:line:col`). Throws an `IpcError` when the file
 * isn't there.
 */
export async function openInEditor(file: string, line?: number, col?: number): Promise<void> {
  if (!existsSync(file)) throw new IpcError(`File not found: ${file}`, 'NOT_FOUND');
  const [command = '', ...args] = editorCommand();
  if (GOTO_EDITOR.test(command)) {
    const at = line == null ? '' : col == null ? `:${line}` : `:${line}:${col}`;
    await launch(command, [...args, '-g', `${file}${at}`]);
  } else {
    await launch(command, [...args, file]);
  }
}

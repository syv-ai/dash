import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { caught } from '@shared/caught';
import { claudeUserSettingsFile, mainRepoRoot } from './claudePaths';

const execFileAsync = promisify(execFile);

/**
 * The settings files that decide what a session in a folder may do, for the
 * policies Dash reads from them. They are the user's and the admin's, not Claude
 * Code's output, so there is no drift to report. Server-managed settings have no
 * documented location on disk and aren't read.
 */

export type SettingsScope = 'managed' | 'user' | 'project';

export interface SettingsSource {
  scope: SettingsScope;
  /** The parsed file, or anything a broken one parsed to. */
  settings: unknown;
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The system directory of the file-based managed settings (managed-settings docs). */
function managedDir(): string | null {
  if (process.platform === 'darwin') return '/Library/Application Support/ClaudeCode';
  if (process.platform === 'linux') return '/etc/claude-code';
  if (process.platform === 'win32') return 'C:\\Program Files\\ClaudeCode';
  return null;
}

async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.promises.readFile(file, 'utf-8')) as unknown;
  } catch {
    return undefined;
  }
}

async function managedFiles(): Promise<string[]> {
  const dir = managedDir();
  if (!dir) return [];
  const dropIns = path.join(dir, 'managed-settings.d');
  let names: string[] = [];
  try {
    names = (await fs.promises.readdir(dropIns)).filter((n) => n.endsWith('.json')).sort();
  } catch {
    // No drop-in directory.
  }
  return [path.join(dir, 'managed-settings.json'), ...names.map((n) => path.join(dropIns, n))];
}

/**
 * The macOS configuration profile (the `com.anthropic.claudecode` managed
 * preferences domain) as JSON, or undefined. Where macOS keeps a managed
 * domain is the OS's convention, not Claude Code's docs.
 */
async function managedPlist(): Promise<unknown> {
  if (process.platform !== 'darwin') return undefined;
  const file = '/Library/Managed Preferences/com.anthropic.claudecode.plist';
  if (!fs.existsSync(file)) return undefined;
  try {
    const { stdout } = await execFileAsync('plutil', ['-convert', 'json', '-o', '-', file], {
      timeout: 5_000,
    });
    return JSON.parse(String(stdout)) as unknown;
  } catch (err) {
    caught('claudeSettings.managedPlist', err);
    return undefined;
  }
}

/** Every source for a session in `cwd`, managed ones first. */
export async function readSettingsSources(cwd: string): Promise<SettingsSource[]> {
  const managed = await Promise.all([...(await managedFiles()).map(readJson), managedPlist()]);
  // The local file sits at the main checkout's root for a worktree session
  // (settings docs, "Where Claude Code keeps the local file"), and an older
  // Claude Code left one in the starting directory, which it still reads.
  const root =
    (await mainRepoRoot(cwd).catch((err: unknown) => {
      caught('claudeSettings.repoRoot', err);
      return null;
    })) ?? cwd;
  const projectFiles = [
    path.join(cwd, '.claude', 'settings.json'),
    path.join(cwd, '.claude', 'settings.local.json'),
    ...(root !== cwd ? [path.join(root, '.claude', 'settings.local.json')] : []),
  ];
  const project = await Promise.all(projectFiles.map(readJson));
  return [
    ...managed.map((settings) => ({ scope: 'managed' as const, settings })),
    { scope: 'user', settings: await readJson(claudeUserSettingsFile()) },
    ...project.map((settings) => ({ scope: 'project' as const, settings })),
  ];
}

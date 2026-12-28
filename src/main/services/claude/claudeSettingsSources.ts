import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { promisify } from 'util';
import { caughtAs } from '@shared/caught';
import { mainRepoRoot, type ClaudeHome } from './claudePaths';
import { isMissing } from './taskTranscripts';

const execFileAsync = promisify(execFile);

/**
 * The settings files that decide what a session in a folder may do, for the
 * policies Dash reads from them. They are the user's and the admin's, not Claude
 * Code's output, so there is no drift to report.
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

/** As `readJson`, but a policy that is there and can't be read throws: it may say anything. */
async function readPolicy(file: string): Promise<unknown> {
  let text: string;
  try {
    text = await fs.promises.readFile(file, 'utf-8');
  } catch (err) {
    if (isMissing(err)) return undefined;
    throw err;
  }
  return JSON.parse(text) as unknown;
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
  const { stdout } = await execFileAsync('plutil', ['-convert', 'json', '-o', '-', file], {
    timeout: 5_000,
  });
  return JSON.parse(String(stdout)) as unknown;
}

const POLICY_KEY = 'SOFTWARE\\Policies\\ClaudeCode';

/** The Windows policy: JSON text in one registry value, of the machine and of the person. */
async function managedRegistry(): Promise<unknown[]> {
  if (process.platform !== 'win32') return [];
  const read = async (hive: string): Promise<unknown> => {
    let printed: string;
    try {
      printed = (await execFileAsync('reg', ['query', `${hive}\\${POLICY_KEY}`, '/v', 'Settings']))
        .stdout;
    } catch {
      // `reg` fails for a key that isn't there: no policy.
      return undefined;
    }
    const value = /\sREG_(?:EXPAND_)?SZ\s+(.+)/.exec(printed)?.[1];
    return value && (JSON.parse(value) as unknown);
  };
  return Promise.all(['HKLM', 'HKCU'].map(read));
}

/**
 * Every policy an organization may have for a session of `home`, wherever it
 * comes from: for a question whose wrong answer keeps a session from starting,
 * so it rejects when one can't be read. The last one claude.ai served the
 * account is in its folder (server-managed-settings docs); without the file it
 * has served none yet.
 */
export async function readOrganizationPolicies(home: ClaudeHome): Promise<unknown[]> {
  // A folder that is away, as with its disk, would pass for one without a policy.
  await fs.promises.access(home.configDir(), fs.constants.R_OK);
  return [
    ...(await Promise.all([
      ...(await managedFiles()).map(readPolicy),
      managedPlist(),
      readPolicy(path.join(home.configDir(), 'remote-settings.json')),
    ])),
    ...(await managedRegistry()),
  ];
}

/** Every source for a session of `home` in `cwd`, managed ones first. Not what claude.ai serves, nor the Windows registry. */
export async function readSettingsSources(
  home: ClaudeHome,
  cwd: string,
): Promise<SettingsSource[]> {
  const managed = await Promise.all([
    ...(await managedFiles()).map(readJson),
    managedPlist().catch(caughtAs('claudeSettings.managedPlist', undefined)),
  ]);
  // The local file sits at the main checkout's root for a worktree session
  // (settings docs, "Where Claude Code keeps the local file"), and an older
  // Claude Code left one in the starting directory, which it still reads.
  const root = (await mainRepoRoot(cwd).catch(caughtAs('claudeSettings.repoRoot', null))) ?? cwd;
  const projectFiles = [
    path.join(cwd, '.claude', 'settings.json'),
    path.join(cwd, '.claude', 'settings.local.json'),
    ...(root !== cwd ? [path.join(root, '.claude', 'settings.local.json')] : []),
  ];
  const project = await Promise.all(projectFiles.map(readJson));
  return [
    ...managed.map((settings) => ({ scope: 'managed' as const, settings })),
    { scope: 'user', settings: await readJson(home.userSettingsFile()) },
    ...project.map((settings) => ({ scope: 'project' as const, settings })),
  ];
}

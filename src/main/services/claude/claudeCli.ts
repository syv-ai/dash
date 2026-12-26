import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type { ClaudeHome } from './claudePaths';
import { caught } from '@shared/caught';
import { IpcError } from '@main/utils/errors';
import {
  CLI_PROBE_TIMEOUT_MS,
  claudeCli,
  detectClaudeCli,
  devClaudeBinOverride,
} from './cliDetection';
import { compareClaudeVersions, parseClaudeVersion } from '@main/claudeContract/claudeVersions';

const execFileAsync = promisify(execFile);

/** Exact match only: a prefix match picks up sibling projects' transcripts (PR #117/#124). */
function findClaudeProjectDir(home: ClaudeHome, cwd: string): string | null {
  try {
    const pathBased = home.projectDir(cwd);
    return fs.existsSync(pathBased) ? pathBased : null;
  } catch (err) {
    caught('claudeCli.projectDir', err, "Claude Code's folder for the project was not checked");
    return null;
  }
}

/**
 * The newest `.jsonl` session's id: newest mtime follows `/clear` and
 * `/compact`, which each write a fresh file.
 */
export function pickLatestSessionId(
  files: Array<{ name: string; mtimeMs: number }>,
): string | null {
  let latest: { name: string; mtimeMs: number } | null = null;
  for (const f of files) {
    if (!f.name.endsWith('.jsonl')) continue;
    if (!latest || f.mtimeMs > latest.mtimeMs) latest = f;
  }
  return latest ? latest.name.slice(0, -'.jsonl'.length) : null;
}

/**
 * The latest Claude session id `home` has for a cwd, for the first dispatch of
 * a task that has no Task.sessionId yet. Claude keys transcripts by the cwd a
 * session started in, so after a worktree move (Task.previousPath) the newest
 * file can be under either dir: both are searched.
 */
export function findLatestSessionId(
  home: ClaudeHome,
  cwd: string,
  previousPath?: string | null,
): string | null {
  const files: Array<{ name: string; mtimeMs: number }> = [];
  for (const dirCwd of previousPath ? [cwd, previousPath] : [cwd]) {
    const projDir = findClaudeProjectDir(home, dirCwd);
    if (!projDir) continue;
    try {
      for (const name of fs.readdirSync(projDir)) {
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(path.join(projDir, name)).mtimeMs;
        } catch {
          // Vanished between readdir and stat — treat as oldest; benign race.
        }
        files.push({ name, mtimeMs });
      }
    } catch (err) {
      // Unreadable dir — treat as empty.
      caught('claudeCli.sessions', err);
    }
  }
  return pickLatestSessionId(files);
}

let cachedClaudePath: string | null = null;

/**
 * Resolve the `claude` executable: startup-detected cache (cliDetection) →
 * `which`/`where.exe` → direct probe of common install locations. Cached per
 * process after the first successful resolution.
 */
export async function findClaudePath(): Promise<string | null> {
  if (cachedClaudePath) return cachedClaudePath;

  const override = devClaudeBinOverride();
  if (override) {
    cachedClaudePath = override;
    return cachedClaudePath;
  }

  const detected = claudeCli().path;
  if (detected) {
    cachedClaudePath = detected;
    return cachedClaudePath;
  }

  try {
    const findCmd = process.platform === 'win32' ? 'where.exe' : 'which';
    const { stdout } = await execFileAsync(findCmd, ['claude'], { timeout: CLI_PROBE_TIMEOUT_MS });
    // where.exe may return multiple lines; prefer .cmd on Windows
    const lines = stdout.trim().split(/\r?\n/).filter(Boolean);
    const resolved =
      process.platform === 'win32'
        ? (lines.find((l) => l.toLowerCase().endsWith('.cmd')) || lines[0])?.trim()
        : lines[0]?.trim();
    if (resolved) {
      cachedClaudePath = resolved;
      return cachedClaudePath;
    }
  } catch (err) {
    // Not in PATH
    caught('claudeCli.find', err);
  }

  const home = os.homedir();
  const candidates: string[] =
    process.platform === 'win32'
      ? [
          path.join(
            process.env.APPDATA || path.join(home, 'AppData', 'Roaming'),
            'npm',
            'claude.cmd',
          ),
          path.join(home, 'AppData', 'Local', 'Programs', 'nodejs', 'claude.cmd'),
          path.join('C:\\Program Files\\nodejs', 'claude.cmd'),
          ...(process.env.NVM_SYMLINK ? [path.join(process.env.NVM_SYMLINK, 'claude.cmd')] : []),
          ...(process.env.VOLTA_HOME
            ? [path.join(process.env.VOLTA_HOME, 'bin', 'claude.cmd')]
            : []),
        ]
      : [path.join(home, '.local/bin/claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
  for (const candidate of candidates) {
    const accessMode = process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK;
    try {
      await fs.promises.access(candidate, accessMode);
    } catch {
      // Not found here
      continue;
    }
    cachedClaudePath = candidate;
    return cachedClaudePath;
  }

  console.info('[findClaudePath] Claude CLI not found in any known location');
  return null;
}

/**
 * Oldest Claude Code Dash runs task sessions on: the supervisor (`--bg`,
 * `attach`, `agents --json`) and worktree-aware resume and reply landed by
 * 2.1.257 (docs/specs/2026-09-20-claude-code-supervisor-sessions.md §6.1).
 */
export const MIN_CLAUDE_VERSION = '2.1.257';

/**
 * Pure floor check. Unknown/unparseable versions fail — the caller decides
 * whether that means "block" (task spawn) or "can't tell yet" (settings UI).
 */
export function versionMeetsMinimum(
  version: string | null | undefined,
  minimum: string = MIN_CLAUDE_VERSION,
): boolean {
  const parsed = parseClaudeVersion(version);
  const min = parseClaudeVersion(minimum);
  if (!parsed || !min) return false;
  return compareClaudeVersions(parsed, min) >= 0;
}

/** Why a task session can't start on this install, or null; one wording for the IPC refusal and the gate panel. */
export function describeUnsupportedClaude(cache: {
  installed: boolean;
  version: string | null;
}): string | null {
  if (!cache.installed) {
    return 'Claude Code CLI not found. Install with: npm install -g @anthropic-ai/claude-code';
  }
  if (versionMeetsMinimum(cache.version)) return null;
  const detected = parseClaudeVersion(cache.version)?.join('.') ?? cache.version ?? 'unknown';
  return `Claude Code ${MIN_CLAUDE_VERSION} or newer is required (found ${detected}). Run: claude update`;
}

/** Throws `UNSUPPORTED_CLI` when the CLI is missing or too old: the floor for any task start. */
export async function requireSupportedClaude(): Promise<void> {
  const reason = describeUnsupportedClaude(await detectClaudeCli());
  if (reason) throw new IpcError(reason, 'UNSUPPORTED_CLI');
}

/**
 * The gate for a hook event newer than MIN_CLAUDE_VERSION: Claude Code drops
 * a settings file with an unknown hook key (GH #127). An unknown version is
 * false, keeping the key out.
 */
export function isClaudeVersionAtLeast(major: number, minor: number, patch: number): boolean {
  const parsed = parseClaudeVersion(claudeCli().version);
  if (!parsed) return false;
  return compareClaudeVersions(parsed, [major, minor, patch]) >= 0;
}

import * as fs from 'fs';
import * as path from 'path';
import { toastRenderer } from '@main/utils/toast';
import { hookServer } from './HookServer';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { ownSessionGuard, TASK_ID_ENV } from './hookSessionGuard';
import {
  type HookEntry,
  type Hook,
  DASH_HOOK_EVENTS,
  entryIsDashOwned,
  mergeHookEntries,
} from './hookSettingsMerge';
import { postCommand, TASK_HOOKS_ENV, taskHooksWith } from './taskHooks';
import { sessionAttribution } from './commitAttribution';

/**
 * The folder's `.claude/settings.local.json`, for a job that last respawned
 * before a task's hooks went into its own settings file (taskHooks.ts):
 * Claude Code doesn't re-read `--settings` while a session lives (verified
 * live, 2.1.337), so until that job respawns these are the only hooks it has.
 * They end at once in a session that has its own (TASK_HOOKS_ENV), and in one
 * Dash didn't start (no TASK_ID_ENV): a `claude` the person runs in the folder.
 */

/** Tracks all settings.local.json paths Dash has written hooks to, for cleanup on exit. */
const writtenSettingsPaths = new Set<string>();

function realPathOr(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return dir;
  }
}

/** Ends a hook outside the jobs these files are for. */
const LEGACY_JOB_GUARD = `[ -n "$${TASK_HOOKS_ENV}" ] && exit 0; [ -n "$${TASK_ID_ENV}" ] || exit 0; `;

/** One toast for hook-write trouble, however many tasks hit it at once. */
const HOOKS_TOAST_KEY = 'hooks:settings.local.json';

export type HookWriteResult = { ok: true } | { ok: false; settingsPath: string; error: string };

/**
 * Write Dash's guarded hooks and statusLine into the folder's
 * .claude/settings.local.json, keeping the user's own entries under the same
 * events. Toasts and logs a failed write itself; the result is for callers
 * that need to know.
 */
export function writeLegacyFolderHooks(cwd: string): HookWriteResult {
  const port = hookServer.port;
  const claudeDir = path.join(cwd, '.claude');
  const settingsPath = path.join(claudeDir, 'settings.local.json');

  // Unreachable in normal startup (main.ts awaits hookServer.start() before
  // IPC); surface a caller outside that path loudly.
  if (port === 0) {
    console.error(
      '[writeLegacyFolderHooks] HookServer port not bound — settings.local.json not updated. ' +
        `Likely a startup-ordering bug (caller invoked before hookServer.start() resolved). cwd=${cwd}`,
    );
    toastRenderer({
      kind: 'error',
      key: HOOKS_TOAST_KEY,
      title: 'Hook server not ready',
      description: `Task hooks couldn't be written for ${path.basename(cwd)}. Restart Dash to recover.`,
    });
    return { ok: false, settingsPath, error: 'HookServer port not bound' };
  }

  // POSIX like the rest; on Windows the hooks stay unguarded.
  const ownSession = process.platform === 'win32' ? '' : ownSessionGuard([cwd, realPathOr(cwd)]);
  const post = postCommand(`$${TASK_ID_ENV}`);
  // No session guard on the statusLine: it is one slot, and the root task's
  // wins in a worktree session under it, which posts as its own task.
  const legacy = taskHooksWith(
    (endpoint, inbox) =>
      LEGACY_JOB_GUARD + (endpoint === 'context' ? '' : ownSession) + post(endpoint, inbox),
  );
  const dashEntries = Object.fromEntries(
    Object.entries(legacy.hooks).map(([event, entries]) => [
      event,
      entries.map((entry) => ({
        ...entry,
        // The brand the merge module recognizes a Dash hook by on the next rewrite.
        hooks: entry.hooks.map((h): Hook => ({ ...h, __dash: true })),
      })),
    ]),
  );

  try {
    // Only inside an existing working directory: a recursive mkdir through a
    // missing cwd leaves a `.claude/` husk where a pruned worktree had been.
    if (!fs.existsSync(cwd)) {
      return { ok: false, settingsPath, error: `working directory does not exist: ${cwd}` };
    }
    if (!fs.existsSync(claudeDir)) {
      fs.mkdirSync(claudeDir, { recursive: true });
    }

    let existing: Record<string, unknown> = {};
    if (fs.existsSync(settingsPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf-8')) as unknown;
        // JSON.parse accepts "null", "42", "[]": only a plain object merges.
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          existing = parsed as Record<string, unknown>;
        } else {
          throw new Error(`settings.local.json is not a JSON object (got ${typeof parsed})`);
        }
      } catch (err) {
        // Back up before overwriting; if the backup fails, never overwrite.
        const backupPath = `${settingsPath}.corrupt-${Date.now()}.bak`;
        try {
          fs.renameSync(settingsPath, backupPath);
          console.error(
            `[writeLegacyFolderHooks] settings.local.json corrupt at ${settingsPath}; backed up to ${backupPath}`,
            err,
          );
          toastRenderer({
            kind: 'warning',
            title: 'settings.local.json was unreadable',
            description: `Backed up to ${path.basename(backupPath)} and rewritten.`,
          });
        } catch (renameErr) {
          console.error(
            '[writeLegacyFolderHooks] Failed to back up corrupt file; leaving on-disk file intact:',
            renameErr,
          );
          toastRenderer({
            kind: 'error',
            key: HOOKS_TOAST_KEY,
            title: "settings.local.json is corrupt and couldn't be backed up",
            description: `Hooks are off for this task. Fix or remove ${path.basename(settingsPath)} manually.`,
          });
          return {
            ok: false,
            settingsPath,
            error: `corrupt settings.local.json; backup rename failed: ${renameErr instanceof Error ? renameErr.message : String(renameErr)}`,
          };
        }
      }
    }

    const existingHooks =
      existing.hooks && typeof existing.hooks === 'object'
        ? (existing.hooks as Record<string, HookEntry[] | undefined>)
        : {};

    const mergedHooks = mergeHookEntries(existingHooks, dashEntries);

    const merged: Record<string, unknown> = {
      ...existing,
      hooks: mergedHooks,
    };

    merged.statusLine = legacy.statusLine;
    merged.attribution = sessionAttribution();

    // Pre-grant the project's .mcp.json servers, so each new worktree doesn't
    // ask "Allow this MCP server?" again: checking .mcp.json in was the opt-in.
    // (A named `enabledMcpjsonServers` list would mean reading .mcp.json on
    // every write.) Either key set by the user or team wins.
    if (
      typeof merged.enableAllProjectMcpServers !== 'boolean' &&
      !Array.isArray(merged.enabledMcpjsonServers)
    ) {
      merged.enableAllProjectMcpServers = true;
    }

    writeFileAtomic(settingsPath, JSON.stringify(merged, null, 2) + '\n');
    writtenSettingsPaths.add(settingsPath);
    return { ok: true };
  } catch (err) {
    console.error('[writeLegacyFolderHooks] Failed:', err);
    toastRenderer({
      kind: 'error',
      key: HOOKS_TOAST_KEY,
      title: `Couldn't write ${path.basename(settingsPath)}`,
      description: 'Hooks are off for this task.',
    });
    return {
      ok: false,
      settingsPath,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** Remove Dash's hooks and attribution from every settings.local.json this run wrote, keeping the user's entries. */
export function cleanupLegacyFolderHooks(): void {
  for (const settingsPath of writtenSettingsPaths) {
    try {
      if (!fs.existsSync(settingsPath)) continue;

      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'));
      const hooks = raw.hooks;

      if (hooks && typeof hooks === 'object') {
        for (const key of DASH_HOOK_EVENTS) {
          const entries = hooks[key];
          if (!Array.isArray(entries)) continue;
          const userOnly = entries.filter((e) => !entryIsDashOwned(e));
          if (userOnly.length === 0) delete hooks[key];
          else hooks[key] = userOnly;
        }
        if (Object.keys(hooks).length === 0) {
          delete raw.hooks;
        }
      }

      delete raw.statusLine;
      delete raw.attribution;

      if (Object.keys(raw).length === 0) {
        fs.unlinkSync(settingsPath);
      } else {
        writeFileAtomic(settingsPath, JSON.stringify(raw, null, 2) + '\n');
      }
    } catch (err) {
      console.error(`[cleanupLegacyFolderHooks] Failed for ${settingsPath}:`, err);
    }
  }

  writtenSettingsPaths.clear();
}

import type { ControlInfo } from '@shared/types';
import {
  ipcMain,
  dialog,
  app,
  shell,
  BrowserWindow,
  Notification,
  clipboard,
  nativeTheme,
} from 'electron';
import { z } from 'zod';
import { parseArgs, parseArgsSafe, errorResponse, ipcError } from './validate';
import { taskEffortSchema } from '@shared/schemas/task';
import type { TaskEffort } from '@shared/effort';
import { claudeUserSettingsFile } from '@main/services/claude';
import { GitService } from '@main/services/git';
import { detectClaudeCli, redetectClaudeCli } from '@main/services/claude';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { isAbsolute, join, resolve } from 'path';
import type { ClaudeCliInfo } from '@shared/types';

const execFileAsync = promisify(execFile);

const FIND_CMD = process.platform === 'win32' ? 'where.exe' : 'which';

// ── IDE registry ──────────────────────────────────────────────
// Ordered by auto-detect preference. Launching via the CLI bundled inside the
// .app avoids relying on the user having run VS Code's "Install 'code' command
// in PATH" (or equivalents), which is the #1 reason "Open in IDE" silently fails.
interface IdeRegistryEntry {
  id: string;
  label: string;
  macAppNames: string[]; // .app bundle basenames to look for
  macCliInBundle: string; // path to CLI inside the .app bundle
  linuxCommand: string; // command expected on PATH on Linux/Windows
  newWindowArgs: string[];
}

const IDE_REGISTRY: IdeRegistryEntry[] = [
  {
    id: 'cursor',
    label: 'Cursor',
    macAppNames: ['Cursor.app'],
    macCliInBundle: 'Contents/Resources/app/bin/cursor',
    linuxCommand: 'cursor',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'vscode',
    label: 'VS Code',
    macAppNames: ['Visual Studio Code.app', 'Visual Studio Code - Insiders.app'],
    macCliInBundle: 'Contents/Resources/app/bin/code',
    linuxCommand: 'code',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'windsurf',
    label: 'Windsurf',
    macAppNames: ['Windsurf.app'],
    macCliInBundle: 'Contents/Resources/app/bin/windsurf',
    linuxCommand: 'windsurf',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    macAppNames: ['Antigravity.app'],
    macCliInBundle: 'Contents/Resources/app/bin/antigravity',
    linuxCommand: 'antigravity',
    newWindowArgs: ['--new-window'],
  },
  {
    id: 'zed',
    label: 'Zed',
    macAppNames: ['Zed.app', 'Zed Preview.app'],
    macCliInBundle: 'Contents/MacOS/cli',
    linuxCommand: 'zed',
    newWindowArgs: ['--new'],
  },
];

interface DetectedIde {
  id: string;
  label: string;
  launcher: string;
  newWindowArgs: string[];
}

async function detectIdes(): Promise<DetectedIde[]> {
  // No caching: detection is cheap (parallelized existsSync on macOS, parallel
  // `which`/`where.exe` on Linux/Windows) and skipping the cache means
  // install/uninstall changes take effect immediately without an app restart.
  const appSearchRoots =
    process.platform === 'darwin' ? ['/Applications', join(homedir(), 'Applications')] : [];

  const launchers = await Promise.all(
    IDE_REGISTRY.map(async (entry): Promise<string | null> => {
      if (process.platform === 'darwin') {
        for (const root of appSearchRoots) {
          for (const appName of entry.macAppNames) {
            const candidate = join(root, appName, entry.macCliInBundle);
            if (existsSync(candidate)) return candidate;
          }
        }
        return null;
      }
      // Linux and Windows: probe PATH via `which` / `where.exe`
      try {
        const { stdout } = await execFileAsync(FIND_CMD, [entry.linuxCommand]);
        return stdout.trim().split(/\r?\n/)[0] || null;
      } catch {
        return null;
      }
    }),
  );

  const results: DetectedIde[] = [];
  IDE_REGISTRY.forEach((entry, i) => {
    const launcher = launchers[i];
    if (launcher) {
      results.push({
        id: entry.id,
        label: entry.label,
        launcher,
        newWindowArgs: entry.newWindowArgs,
      });
    }
  });

  return results;
}

let cachedEditor: string | null = null;

async function detectEditor(): Promise<string> {
  if (cachedEditor) return cachedEditor;

  // Check environment variables first
  for (const envVar of ['VISUAL', 'EDITOR']) {
    const val = process.env[envVar];
    if (val) {
      cachedEditor = val;
      return val;
    }
  }

  // Probe for known editors
  for (const editor of ['cursor', 'code', 'zed']) {
    try {
      await execFileAsync(FIND_CMD, [editor]);
      cachedEditor = editor;
      return editor;
    } catch {
      // Not found, try next
    }
  }

  // Fallback to system opener
  if (process.platform === 'darwin') {
    cachedEditor = 'open';
  } else if (process.platform === 'win32') {
    cachedEditor = 'start';
  } else {
    cachedEditor = 'xdg-open';
  }
  return cachedEditor;
}

// In dev (pnpm dev) we display "{latest-published}.DEV" so the version surface
// matches what a packaged user would see, plus a clear DEV marker. Cached for
// the session: GitHub API is rate-limited and the answer doesn't change mid-run.
let cachedDevVersion: string | null = null;

async function getDevVersion(): Promise<string> {
  if (cachedDevVersion) return cachedDevVersion;
  const localVersion = app.getVersion();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const response = await fetch('https://api.github.com/repos/syv-ai/dash/releases/latest', {
      headers: { 'User-Agent': 'dash-app', Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    if (response.ok) {
      const data = (await response.json()) as { tag_name?: string };
      const tag = (data.tag_name || '').replace(/^v/, '').trim();
      if (tag) {
        cachedDevVersion = `${tag}.DEV`;
        return cachedDevVersion;
      }
    }
  } catch {
    // Best effort — fall through to local version
  }
  cachedDevVersion = `${localVersion}.DEV`;
  return cachedDevVersion;
}

/** The control API's Settings surface (control/index.ts), which ipc may not import; main.ts passes it. */
export interface AppControlPort {
  setOrchestratorAccess(enabled: boolean): Promise<void>;
  controlInfo(): Promise<ControlInfo>;
}

/** Without main.ts's port: the switch does nothing, and the info call fails. */
const NO_CONTROL: AppControlPort = {
  setOrchestratorAccess: async () => {},
  controlInfo: () => Promise.reject(new Error('the control API is not wired')),
};

export function registerAppIpc(control: AppControlPort = NO_CONTROL): void {
  ipcMain.handle('app:getVersion', async () => {
    if (!app.isPackaged) {
      return getDevVersion();
    }
    return app.getVersion();
  });

  ipcMain.handle('app:openExternal', async (_event, url: string) => {
    parseArgs('app:openExternal', z.string(), url);
    await shell.openExternal(url);
  });

  // Electron's clipboard module bypasses the web clipboard API, which is
  // unreliable on Linux (Wayland permission prompts, silent failures when
  // the page loses focus between keydown and the async write).
  ipcMain.on('app:clipboardWriteText', (_event, text: string) => {
    const v = parseArgsSafe('app:clipboardWriteText', z.string(), text);
    if (v === undefined) return;
    clipboard.writeText(text);
  });
  // Reveal a file or folder in the OS file manager (Finder on macOS).
  ipcMain.on('app:showItemInFolder', (_event, path: string) => {
    const v = parseArgsSafe(
      'app:showItemInFolder',
      z.string().refine((p) => isAbsolute(p)),
      path,
    );
    if (v === undefined) return;
    shell.showItemInFolder(v);
  });
  ipcMain.handle('app:clipboardReadText', () => {
    return clipboard.readText();
  });
  ipcMain.handle('app:clipboardHasImage', () => {
    return clipboard.availableFormats().some((f) => f.startsWith('image/'));
  });

  ipcMain.handle('app:showOpenDialog', async () => {
    try {
      const win = BrowserWindow.getFocusedWindow();
      const result = win
        ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
        : await dialog.showOpenDialog({ properties: ['openDirectory'] });

      if (result.canceled || result.filePaths.length === 0) {
        return { success: true, data: [] };
      }

      return { success: true, data: result.filePaths };
    } catch (error) {
      return errorResponse(error);
    }
  });

  ipcMain.handle('app:pickExecutable', async () => {
    try {
      const win = BrowserWindow.getFocusedWindow();
      // On macOS, treat .app bundles as directories so the user can drill into
      // Contents/MacOS/<binary> if they need the actual executable.
      const properties: Electron.OpenDialogOptions['properties'] =
        process.platform === 'darwin' ? ['openFile', 'treatPackageAsDirectory'] : ['openFile'];
      const options: Electron.OpenDialogOptions = { properties };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);

      if (result.canceled || result.filePaths.length === 0) {
        return { success: true, data: null };
      }
      return { success: true, data: result.filePaths[0] };
    } catch (error) {
      return errorResponse(error);
    }
  });

  ipcMain.handle('app:detectGit', async (_event, folderPath: string) => {
    try {
      parseArgs('app:detectGit', z.string(), folderPath);
      return { success: true, data: await GitService.detectRepo(folderPath) };
    } catch (error) {
      return errorResponse(error);
    }
  });

  ipcMain.handle('git:init', async (_event, folderPath: string) => {
    try {
      parseArgs('git:init', z.string(), folderPath);
      await execFileAsync('git', ['init'], { cwd: folderPath, timeout: 10000 });
      return { success: true, data: null };
    } catch (error) {
      return errorResponse(error);
    }
  });

  ipcMain.on('app:setDesktopNotification', (_event, opts: { enabled: boolean }) => {
    const v = parseArgsSafe(
      'app:setDesktopNotification',
      z.looseObject({ enabled: z.boolean() }),
      opts,
    );
    if (v === undefined) return;
    void (async () => {
      try {
        const { setDesktopNotification } = await import('@main/services/session');
        setDesktopNotification(opts);

        // Fire a test notification when newly enabled so macOS prompts for permission
        if (opts.enabled) {
          try {
            const n = new Notification({
              title: 'Dash',
              body: 'Notifications enabled!',
            });
            n.show();
          } catch (err) {
            console.error(
              '[app:setDesktopNotification] Test notification failed (permission denied?):',
              err,
            );
          }
        }
      } catch (err) {
        console.error('[app:setDesktopNotification] Failed:', err);
      }
    })();
  });

  // Read effective commit attribution from Claude Code settings hierarchy
  ipcMain.handle(
    'app:getClaudeAttribution',
    (_event, projectPath?: string): { success: boolean; data?: string | null; error?: string } => {
      try {
        parseArgs('app:getClaudeAttribution', z.string().optional(), projectPath);
        // Check project-level settings first (higher precedence)
        if (projectPath) {
          const repoSettings = join(projectPath, '.claude', 'settings.json');
          if (existsSync(repoSettings)) {
            const parsed = JSON.parse(readFileSync(repoSettings, 'utf-8'));
            if (parsed?.attribution?.commit !== undefined) {
              return { success: true, data: parsed.attribution.commit };
            }
          }
        }

        // Fall back to global settings
        const globalSettings = claudeUserSettingsFile();
        if (existsSync(globalSettings)) {
          const parsed = JSON.parse(readFileSync(globalSettings, 'utf-8'));
          if (parsed?.attribution?.commit !== undefined) {
            return { success: true, data: parsed.attribution.commit };
          }
        }

        // No custom attribution configured — Claude uses its built-in default
        return { success: true, data: null };
      } catch (err) {
        console.error('[app:getClaudeAttribution] Failed to read settings:', err);
        return errorResponse(err);
      }
    },
  );

  ipcMain.on('app:setCommitAttribution', (_event, value: string | undefined) => {
    if (
      value !== undefined &&
      parseArgsSafe('app:setCommitAttribution', z.string(), value) === undefined
    ) {
      return;
    }
    void (async () => {
      try {
        const { setCommitAttribution } = await import('@main/services/session');
        setCommitAttribution(value);
      } catch (err) {
        console.error('[app:setCommitAttribution] Failed:', err);
      }
    })();
  });

  ipcMain.on('app:setClaudeEnvVars', (_event, vars: Record<string, string>) => {
    const v = parseArgsSafe('app:setClaudeEnvVars', z.record(z.string(), z.string()), vars);
    if (v === undefined) return;
    void (async () => {
      try {
        const { setClaudeEnvVars } = await import('@main/services/session');
        setClaudeEnvVars(vars);
      } catch (err) {
        console.error('[app:setClaudeEnvVars] Failed:', err);
      }
    })();
  });

  ipcMain.on('app:setSyncShellEnv', (_event, enabled: boolean) => {
    const v = parseArgsSafe('app:setSyncShellEnv', z.boolean(), enabled);
    if (v === undefined) return;
    void (async () => {
      try {
        const { setSyncShellEnv } = await import('@main/services/session');
        setSyncShellEnv(enabled);
      } catch (err) {
        console.error('[app:setSyncShellEnv] Failed:', err);
      }
    })();
  });

  ipcMain.on('app:setStopSessionsOnQuit', (_event, enabled: boolean) => {
    const v = parseArgsSafe('app:setStopSessionsOnQuit', z.boolean(), enabled);
    if (v === undefined) return;
    void (async () => {
      try {
        const { setStopSessionsOnQuit } = await import('@main/services/session');
        setStopSessionsOnQuit(v);
      } catch (err) {
        console.error('[app:setStopSessionsOnQuit] Failed:', err);
      }
    })();
  });

  ipcMain.on('app:setIsDark', (_event, isDark: boolean) => {
    const v = parseArgsSafe('app:setIsDark', z.boolean(), isDark);
    if (v === undefined) return;
    void (async () => {
      try {
        const { setAppIsDark } = await import('@main/services/session');
        setAppIsDark(v);
      } catch (err) {
        console.error('[app:setIsDark] Failed:', err);
      }
    })();
  });

  ipcMain.on('app:setThemeSource', (_event, source: unknown) => {
    const v = parseArgsSafe('app:setThemeSource', z.enum(['system', 'light', 'dark']), source);
    if (v !== undefined) nativeTheme.themeSource = v;
  });

  ipcMain.on('app:setOrchestratorAccess', (_event, enabled: boolean) => {
    const v = parseArgsSafe('app:setOrchestratorAccess', z.boolean(), enabled);
    if (v === undefined) return;
    void (async () => {
      try {
        await control.setOrchestratorAccess(v);
      } catch (err) {
        console.error('[app:setOrchestratorAccess] Failed:', err);
      }
    })();
  });

  ipcMain.handle('app:getControlInfo', async () => {
    try {
      return { success: true, data: await control.controlInfo() };
    } catch (error) {
      return errorResponse(error);
    }
  });

  // Settings → Claude's Effort, Ultracode included, as the default (defaultEffortFrom).
  ipcMain.on('app:setDefaultEffort', (_event, effort: TaskEffort | null) => {
    const v = parseArgsSafe('app:setDefaultEffort', taskEffortSchema.nullable(), effort);
    if (v === undefined) return;
    void (async () => {
      try {
        const { setDefaultEffort } = await import('@main/services/session');
        setDefaultEffort(v);
      } catch (err) {
        console.error('[app:setDefaultEffort] Failed:', err);
      }
    })();
  });

  ipcMain.handle('app:detectClaude', async (_event, args?: { refresh?: boolean }) => {
    try {
      // Await the startup probe so an early call can't observe the pre-probe
      // "not installed" placeholder; `refresh` re-runs it after an install/update.
      const cache = await (args?.refresh ? redetectClaudeCli() : detectClaudeCli());
      const { describeUnsupportedClaude, MIN_CLAUDE_VERSION } =
        await import('@main/services/claude');
      const unsupportedReason = describeUnsupportedClaude(cache);
      const data: ClaudeCliInfo = {
        ...cache,
        minVersion: MIN_CLAUDE_VERSION,
        supported: unsupportedReason === null,
        unsupportedReason,
      };
      return { success: true, data };
    } catch (error) {
      console.error('[app:detectClaude] Failed:', error);
      return errorResponse(error);
    }
  });

  ipcMain.handle(
    'app:openInIDE',
    async (
      _event,
      args: {
        folderPath: string;
        ide?: string;
        // Only used when ide === 'custom'. Args may contain the literal token
        // {path}; if absent, folderPath is appended. SECURITY: keep using
        // execFile (argv-based) — never switch to exec/shell:true, or these
        // user-supplied args become shell-injectable.
        customCommand?: { path: string; args: string[] };
      },
    ) => {
      try {
        parseArgs(
          'app:openInIDE',
          z.looseObject({
            folderPath: z.string(),
            ide: z.string().optional(),
            customCommand: z
              .looseObject({ path: z.string(), args: z.array(z.string()) })
              .optional(),
          }),
          args,
        );
        if (!existsSync(args.folderPath)) {
          return ipcError(`Path not found: ${args.folderPath}`, 'NOT_FOUND');
        }

        if (args.ide === 'custom') {
          const custom = args.customCommand;
          if (!custom?.path) {
            return { success: false, error: 'No custom IDE configured' };
          }
          if (!existsSync(custom.path)) {
            return ipcError(`Custom IDE not found: ${custom.path}`, 'NOT_FOUND');
          }
          const substituted = custom.args.map((a) => a.replace('{path}', args.folderPath));
          const finalArgs = custom.args.some((a) => a.includes('{path}'))
            ? substituted
            : [...substituted, args.folderPath];
          await execFileAsync(custom.path, finalArgs);
          return { success: true, data: null };
        }

        const detected = await detectIdes();
        if (detected.length === 0) {
          return { success: false, error: 'No supported IDE found on this machine' };
        }

        const target =
          args.ide && args.ide !== 'auto' ? detected.find((d) => d.id === args.ide) : detected[0];

        if (!target) {
          const entry = IDE_REGISTRY.find((e) => e.id === args.ide);
          const label = entry?.label ?? args.ide;
          return {
            success: false,
            error: `${label} is not installed or its launcher could not be found`,
          };
        }

        // On Windows, IDE binaries are typically .cmd wrappers that must run via cmd.exe
        if (process.platform === 'win32') {
          await execFileAsync('cmd.exe', [
            '/c',
            target.launcher,
            ...target.newWindowArgs,
            args.folderPath,
          ]);
        } else {
          await execFileAsync(target.launcher, [...target.newWindowArgs, args.folderPath]);
        }
        return { success: true, data: null };
      } catch (error) {
        return errorResponse(error);
      }
    },
  );

  ipcMain.handle('app:detectAvailableIDEs', async () => {
    try {
      const detected = await detectIdes();
      return {
        success: true,
        data: detected.map(({ id, label }) => ({ id, label })),
      };
    } catch (error) {
      return errorResponse(error);
    }
  });

  ipcMain.handle(
    'app:openInEditor',
    async (_event, args: { cwd: string; filePath: string; line?: number; col?: number }) => {
      try {
        parseArgs(
          'app:openInEditor',
          z.looseObject({
            cwd: z.string(),
            filePath: z.string(),
            line: z.number().optional(),
            col: z.number().optional(),
          }),
          args,
        );
        const resolved = resolve(args.cwd, args.filePath);
        if (!existsSync(resolved)) {
          return ipcError(`File not found: ${resolved}`, 'NOT_FOUND');
        }

        const editor = await detectEditor();

        // Build location string with line:col for editors that support -g
        const isGotoEditor = /[\\/]?(cursor|code|zed)(\.cmd|\.exe)?$/i.test(editor);

        if (isGotoEditor) {
          const location =
            args.line != null && args.col != null
              ? `${resolved}:${args.line}:${args.col}`
              : args.line != null
                ? `${resolved}:${args.line}`
                : resolved;
          if (process.platform === 'win32') {
            await execFileAsync('cmd.exe', ['/c', editor, '-g', location]);
          } else {
            await execFileAsync(editor, ['-g', location]);
          }
        } else if (editor === 'open') {
          await execFileAsync('open', [resolved]);
        } else if (editor === 'start') {
          // Windows fallback — empty title arg keeps `start` from treating the path as a window title
          await execFileAsync('cmd.exe', ['/c', 'start', '', resolved]);
        } else {
          // Generic editor (vim, nano, etc.) — just open the file
          await execFileAsync(editor, [resolved]);
        }

        return { success: true, data: null };
      } catch (error) {
        return errorResponse(error);
      }
    },
  );
}

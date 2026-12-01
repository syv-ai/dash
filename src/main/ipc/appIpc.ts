import { handle, on } from './handle';
import type { ClaudeCliInfo } from '@shared/types';
import { dialog, shell, BrowserWindow, clipboard } from 'electron';
import { z } from 'zod';
import { errorResponse } from './validate';
import type { ControlPort } from './ports';
import { displayVersion } from '@main/services/appUpdate';
import { detectClaudeCli, readCommitAttribution, redetectClaudeCli } from '@main/services/claude';
import { availableIdes, openInEditor, openInIde } from '@main/services/editor';
import { GitService } from '@main/services/git';
import { keychainAvailable, secretsWritable } from '@main/utils/keychain';
import { isAbsolute, resolve } from 'path';

export function registerAppIpc(control: Pick<ControlPort, 'controlInfo'>): void {
  handle('app:getVersion', () => displayVersion());

  handle('app:secretStorage', () => ({
    keychain: keychainAvailable(),
    writable: secretsWritable(),
  }));

  // Electron's clipboard module bypasses the web clipboard API, which is
  // unreliable on Linux (Wayland permission prompts, silent failures when
  // the page loses focus between keydown and the async write).
  on('app:clipboardWriteText', [z.string()], (_event, text) => clipboard.writeText(text));
  on('app:showItemInFolder', [z.string().refine((p) => isAbsolute(p))], (_event, path) =>
    shell.showItemInFolder(path),
  );
  handle('app:clipboardReadText', () => {
    return clipboard.readText();
  });
  handle('app:clipboardHasImage', () => {
    return clipboard.availableFormats().some((f) => f.startsWith('image/'));
  });

  handle('app:showOpenDialog', async () => {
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

  handle('app:pickExecutable', async () => {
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

  handle('app:detectGit', [z.string()], async (_event, folderPath) => {
    return { success: true, data: await GitService.detectRepo(folderPath) };
  });

  handle('git:init', [z.string()], async (_event, folderPath) => {
    await GitService.init(folderPath);
    return { success: true, data: null };
  });

  handle('app:getClaudeAttribution', [z.string().optional()], async (_event, projectPath) => ({
    success: true,
    data: await readCommitAttribution(projectPath),
  }));

  handle('app:getControlInfo', async () => {
    try {
      return { success: true, data: await control.controlInfo() };
    } catch (error) {
      return errorResponse(error);
    }
  });

  handle(
    'app:detectClaude',
    [z.object({ refresh: z.boolean().optional() }).optional()],
    async (_event, args) => {
      try {
        const refresh = args?.refresh;
        // Await the startup probe so an early call can't observe the pre-probe
        // "not installed" placeholder; `refresh` re-runs it after an install/update.
        const cache = await (refresh ? redetectClaudeCli() : detectClaudeCli());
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
    },
  );

  handle(
    'app:openInIDE',
    [
      z.looseObject({
        folderPath: z.string(),
        ide: z.string().optional(),
        customCommand: z.looseObject({ path: z.string(), args: z.array(z.string()) }).optional(),
      }),
    ],
    async (_event, args) => {
      await openInIde(args.folderPath, args.ide, args.customCommand);
      return { success: true, data: null };
    },
  );

  handle('app:detectAvailableIDEs', () => {
    try {
      return { success: true, data: availableIdes() };
    } catch (error) {
      return errorResponse(error);
    }
  });

  handle(
    'app:openInEditor',
    [
      z.looseObject({
        cwd: z.string(),
        filePath: z.string(),
        line: z.number().optional(),
        col: z.number().optional(),
      }),
    ],
    async (_event, args) => {
      await openInEditor(resolve(args.cwd, args.filePath), args.line, args.col);
      return { success: true, data: null };
    },
  );
}

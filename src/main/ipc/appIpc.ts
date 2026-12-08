import { handle, on } from './handle';
import { dialog, shell, BrowserWindow, clipboard } from 'electron';
import { z } from 'zod';
import type { ControlPort, MenuPort } from './ports';
import { displayVersion } from '@main/services/appUpdate';
import { availableIdes, openInEditor, openInIde } from '@main/services/editor';
import { keychainAvailable, secretsWritable } from '@main/utils/keychain';
import { isAbsolute, resolve } from 'path';

const chordSchema = z.object({
  meta: z.boolean(),
  ctrl: z.boolean(),
  alt: z.boolean(),
  shift: z.boolean(),
  key: z.string().min(1),
  physical: z.boolean().optional(),
});
const menuEntrySchema = z.union([
  z.object({ id: z.string(), label: z.string(), chord: chordSchema.nullable() }),
  z.object({ separator: z.literal(true) }),
]);
const menuSchema = z.object({ file: z.array(menuEntrySchema), go: z.array(menuEntrySchema) });

export function registerAppIpc({
  control,
  menu,
}: {
  control: Pick<ControlPort, 'controlInfo' | 'answerOrchestratorAccess'>;
  menu: MenuPort;
}): void {
  handle('app:getVersion', async () => ({ success: true, data: await displayVersion() }));

  handle('app:secretStorage', () => ({
    success: true,
    data: { keychain: keychainAvailable(), writable: secretsWritable() },
  }));

  // Electron's clipboard module bypasses the web clipboard API, which is
  // unreliable on Linux (Wayland permission prompts, silent failures when
  // the page loses focus between keydown and the async write).
  on('app:clipboardWriteText', [z.string()], (_event, text) => clipboard.writeText(text));
  on('app:showItemInFolder', [z.string().refine((p) => isAbsolute(p))], (_event, path) =>
    shell.showItemInFolder(path),
  );
  on('app:setMenu', [menuSchema], (_event, model) => menu.setAppMenu(model));
  on('app:closeWindow', [], (event) => BrowserWindow.fromWebContents(event.sender)?.close());
  handle('app:clipboardReadText', () => ({ success: true, data: clipboard.readText() }));
  handle('app:clipboardHasImage', () => ({
    success: true,
    data: clipboard.availableFormats().some((f) => f.startsWith('image/')),
  }));

  handle('app:showOpenDialog', async () => {
    const win = BrowserWindow.getFocusedWindow();
    const result = win
      ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return { success: true, data: result.canceled ? [] : result.filePaths };
  });

  handle('app:pickExecutable', async () => {
    const win = BrowserWindow.getFocusedWindow();
    // On macOS, treat .app bundles as directories so the user can drill into
    // Contents/MacOS/<binary> if they need the actual executable.
    const properties: Electron.OpenDialogOptions['properties'] =
      process.platform === 'darwin' ? ['openFile', 'treatPackageAsDirectory'] : ['openFile'];
    const options: Electron.OpenDialogOptions = { properties };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    const picked = result.canceled ? undefined : result.filePaths[0];
    return { success: true, data: picked ?? null };
  });

  on(
    'app:orchestratorAccessAnswer',
    [z.object({ id: z.string(), allowed: z.boolean() })],
    (_event, answer) => void control.answerOrchestratorAccess(answer),
  );

  handle('app:getControlInfo', async () => ({ success: true, data: await control.controlInfo() }));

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
      return { success: true };
    },
  );

  handle('app:detectAvailableIDEs', () => ({ success: true, data: availableIdes() }));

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
      return { success: true };
    },
  );
}

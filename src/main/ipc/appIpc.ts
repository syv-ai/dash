import { dialog, shell, BrowserWindow, clipboard } from 'electron';
import { resolve } from 'path';
import { appContract } from '@shared/ipc/contracts';
import type { ControlPort, MenuPort } from './ports';
import { implement } from './implement';
import { displayVersion } from '@main/services/appUpdate';
import { availableIdes, openInEditor, openInIde } from '@main/services/editor';
import { keychainAvailable, secretsWritable } from '@main/utils/keychain';

export function registerAppIpc({
  control,
  menu,
}: {
  control: Pick<ControlPort, 'controlInfo' | 'answerOrchestratorAccess'>;
  menu: MenuPort;
}): void {
  implement(appContract, {
    'app:getVersion': () => displayVersion(),
    'app:secretStorage': () => ({ keychain: keychainAvailable(), writable: secretsWritable() }),

    // Electron's clipboard module bypasses the web clipboard API, which is
    // unreliable on Linux (Wayland permission prompts, silent failures when
    // the page loses focus between keydown and the async write).
    'app:clipboardWriteText': (_event, text) => clipboard.writeText(text),
    'app:clipboardReadText': () => clipboard.readText(),
    'app:clipboardHasImage': () => clipboard.availableFormats().some((f) => f.startsWith('image/')),
    'app:showItemInFolder': (_event, path) => shell.showItemInFolder(path),
    'app:setMenu': (_event, model) => menu.setAppMenu(model),
    'app:closeWindow': (event) => BrowserWindow.fromWebContents(event.sender)?.close(),

    'app:showOpenDialog': async () => {
      const win = BrowserWindow.getFocusedWindow();
      const result = win
        ? await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
        : await dialog.showOpenDialog({ properties: ['openDirectory'] });
      return result.canceled ? [] : result.filePaths;
    },

    'app:pickExecutable': async () => {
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
      return picked ?? null;
    },

    'app:orchestratorAccessAnswer': (_event, answer) =>
      void control.answerOrchestratorAccess(answer),
    'app:getControlInfo': () => control.controlInfo(),
    'app:openInIDE': (_event, args) => openInIde(args.folderPath, args.ide, args.customCommand),
    'app:detectAvailableIDEs': () => availableIdes(),
    'app:openInEditor': (_event, args) =>
      openInEditor(resolve(args.cwd, args.filePath), args.line, args.col),
  });
}

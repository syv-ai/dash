import { dialog, shell, BrowserWindow, clipboard } from 'electron';
import { resolve } from 'path';
import { appContract } from '@shared/ipc/contracts';
import type { ControlPort, MenuPort } from './ports';
import { implement } from './implement';
import { displayVersion } from '@main/services/appUpdate';
import { availableIdes, openInEditor, openInIde } from '@main/services/editor';
import { setFrameChords } from '@main/utils/frameKeys';
import { savePastedPicture } from '@main/utils/pastedPicture';
import { keychainAvailable, secretsWritable } from '@main/utils/keychain';

/** What the person picks in the native dialog, over the window they are in; none when they cancel. */
async function pick(options: Electron.OpenDialogOptions): Promise<string[]> {
  const win = BrowserWindow.getFocusedWindow();
  const { canceled, filePaths } = win
    ? await dialog.showOpenDialog(win, options)
    : await dialog.showOpenDialog(options);
  return canceled ? [] : filePaths;
}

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
    'app:clipboardSaveImage': async () => {
      const image = clipboard.readImage();
      return image.isEmpty() ? null : savePastedPicture(image.toPNG());
    },
    'app:showItemInFolder': (_event, path) => shell.showItemInFolder(path),
    'app:setMenu': (_event, model) => menu.setAppMenu(model),
    'app:setFrameChords': (event, chords) => setFrameChords(event.sender, chords),
    'app:closeWindow': (event) => BrowserWindow.fromWebContents(event.sender)?.close(),

    'app:showOpenDialog': () => pick({ properties: ['openDirectory'] }),
    'app:pickFiles': (_event, { folder }) =>
      pick({ defaultPath: folder, properties: ['openFile', 'multiSelections'] }),
    'app:pickExecutable': async () => {
      // On macOS, treat .app bundles as directories so the user can drill into
      // Contents/MacOS/<binary> if they need the actual executable.
      const properties: Electron.OpenDialogOptions['properties'] =
        process.platform === 'darwin' ? ['openFile', 'treatPackageAsDirectory'] : ['openFile'];
      return (await pick({ properties }))[0] ?? null;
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

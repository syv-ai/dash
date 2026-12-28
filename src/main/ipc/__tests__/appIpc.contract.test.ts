import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const m = vi.hoisted(() => {
  return {
    displayVersion: vi.fn(),
    showItemInFolder: vi.fn(),
    clipboardWriteText: vi.fn(),
    clipboardReadText: vi.fn(),
    availableFormats: vi.fn(),
    readImage: vi.fn(),
    showOpenDialog: vi.fn(),
    getFocusedWindow: vi.fn(),
    editor: { availableIdes: vi.fn(), openInEditor: vi.fn(), openInIde: vi.fn() },
    controlInfo: vi.fn(),
    answerOrchestratorAccess: vi.fn(async () => {}),
    setAppMenu: vi.fn(),
  };
});

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: { showItemInFolder: m.showItemInFolder },
  clipboard: {
    writeText: m.clipboardWriteText,
    readText: m.clipboardReadText,
    availableFormats: m.availableFormats,
    readImage: m.readImage,
  },
  dialog: { showOpenDialog: m.showOpenDialog },
  BrowserWindow: { getFocusedWindow: m.getFocusedWindow },
}));
vi.mock('@main/services/appUpdate/displayVersion', () => ({ displayVersion: m.displayVersion }));
vi.mock('@main/services/editor/externalEditor', () => m.editor);

import { ipcMain } from 'electron';
import { readFileSync, rmSync } from 'fs';
import { dirname, extname, isAbsolute, resolve } from 'path';
import { registerAppIpc } from '../appIpc';

const VALIDATION = { success: false, code: 'VALIDATION' };

// Captured once at registration: beforeEach's clearAllMocks would wipe the mock calls.
let handleCalls: Parameters<typeof ipcMain.handle>[] = [];
let onCalls: Parameters<typeof ipcMain.on>[] = [];

function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  const call = handleCalls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  return Promise.resolve(call[1]({} as Electron.IpcMainInvokeEvent, ...args));
}

function send(channel: string, ...args: unknown[]): void {
  const call = onCalls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`${channel} not registered`);
  call[1]({} as Electron.IpcMainEvent, ...args);
}

beforeAll(() => {
  // The control API's and the menu's ports, as main.ts passes them.
  registerAppIpc({
    control: {
      controlInfo: async () => m.controlInfo(),
      answerOrchestratorAccess: m.answerOrchestratorAccess,
    },
    menu: { setAppMenu: m.setAppMenu },
  });
  handleCalls = [...vi.mocked(ipcMain.handle).mock.calls];
  onCalls = [...vi.mocked(ipcMain.on).mock.calls];
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  m.getFocusedWindow.mockReturnValue(null);
});

describe('app IPC handle channels', () => {
  // app:getVersion takes no arguments.
  it('app:getVersion delegates to displayVersion', async () => {
    m.displayVersion.mockResolvedValue('1.2.3');
    expect(await invoke('app:getVersion')).toEqual({ success: true, data: '1.2.3' });
  });

  // app:clipboardReadText takes no arguments.
  it('app:clipboardReadText delegates to clipboard.readText', async () => {
    m.clipboardReadText.mockReturnValue('copied');
    expect(await invoke('app:clipboardReadText')).toEqual({ success: true, data: 'copied' });
    expect(m.clipboardReadText).toHaveBeenCalled();
  });

  // app:clipboardHasImage takes no arguments.
  it('app:clipboardHasImage delegates to clipboard.availableFormats', async () => {
    m.availableFormats.mockReturnValue(['text/plain', 'image/png']);
    expect(await invoke('app:clipboardHasImage')).toEqual({ success: true, data: true });
    m.availableFormats.mockReturnValue(['text/plain']);
    expect(await invoke('app:clipboardHasImage')).toEqual({ success: true, data: false });
  });

  it('app:clipboardSaveImage writes the picture to a file of its own', async () => {
    m.readImage.mockReturnValue({ isEmpty: () => false, toPNG: () => Buffer.from('a picture') });
    const paths: string[] = [];
    for (let i = 0; i < 2; i++) {
      const { data } = (await invoke('app:clipboardSaveImage')) as { data: string };
      paths.push(data);
    }
    try {
      expect(new Set(paths).size).toBe(2);
      for (const path of paths) {
        expect(isAbsolute(path)).toBe(true);
        expect(extname(path)).toBe('.png');
        expect(readFileSync(path, 'utf8')).toBe('a picture');
      }
    } finally {
      for (const path of paths) rmSync(dirname(path), { recursive: true });
    }
    m.readImage.mockReturnValue({ isEmpty: () => true });
    expect(await invoke('app:clipboardSaveImage')).toEqual({ success: true, data: null });
  });

  // app:showOpenDialog takes no arguments.
  it('app:showOpenDialog delegates to dialog.showOpenDialog', async () => {
    m.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/repos/a'] });
    expect(await invoke('app:showOpenDialog')).toEqual({ success: true, data: ['/repos/a'] });
    expect(m.showOpenDialog).toHaveBeenCalledWith({ properties: ['openDirectory'] });

    m.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await invoke('app:showOpenDialog')).toEqual({ success: true, data: [] });
  });

  it('app:pickFiles gives the files picked, the dialog opening in the folder', async () => {
    m.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/w/a', '/w/b'] });
    const picked = await invoke('app:pickFiles', { folder: '/w' });
    expect(picked).toEqual({ success: true, data: ['/w/a', '/w/b'] });
    expect(m.showOpenDialog.mock.lastCall?.at(-1)).toEqual({
      defaultPath: '/w',
      properties: ['openFile', 'multiSelections'],
    });
    m.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await invoke('app:pickFiles', { folder: '/w' })).toEqual({ success: true, data: [] });
  });

  // app:pickExecutable takes no arguments.
  it('app:pickExecutable delegates to dialog.showOpenDialog', async () => {
    m.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/bin/a', '/bin/b'] });
    expect(await invoke('app:pickExecutable')).toEqual({ success: true, data: '/bin/a' });
    expect(m.showOpenDialog).toHaveBeenCalledWith({
      properties: expect.arrayContaining(['openFile']),
    });

    m.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await invoke('app:pickExecutable')).toEqual({ success: true, data: null });
  });

  // app:getControlInfo takes no arguments.
  it('app:getControlInfo delegates to control.controlInfo', async () => {
    m.controlInfo.mockReturnValue({ socket: '/tmp/dash.sock' });
    expect(await invoke('app:getControlInfo')).toEqual({
      success: true,
      data: { socket: '/tmp/dash.sock' },
    });
    expect(m.controlInfo).toHaveBeenCalled();
  });

  it('app:openInIDE rejects a malformed argument', async () => {
    expect(await invoke('app:openInIDE', { folderPath: 42 })).toMatchObject(VALIDATION);
    expect(m.editor.openInIde).not.toHaveBeenCalled();
  });

  it('app:openInIDE delegates to openInIde', async () => {
    m.editor.openInIde.mockResolvedValue(undefined);
    const customCommand = { path: '/bin/ide', args: ['--open', '{path}'] };
    const args = { folderPath: '/repos/a', ide: 'custom', customCommand };
    expect(await invoke('app:openInIDE', args)).toEqual({ success: true });
    expect(m.editor.openInIde).toHaveBeenCalledWith('/repos/a', 'custom', customCommand);
  });

  // app:detectAvailableIDEs takes no arguments.
  it('app:detectAvailableIDEs delegates to availableIdes', async () => {
    m.editor.availableIdes.mockReturnValue([{ id: 'zed', label: 'Zed' }]);
    expect(await invoke('app:detectAvailableIDEs')).toEqual({
      success: true,
      data: [{ id: 'zed', label: 'Zed' }],
    });
  });

  it('app:openInEditor rejects a malformed argument', async () => {
    expect(await invoke('app:openInEditor', { cwd: '/repos/a' })).toMatchObject(VALIDATION);
    expect(m.editor.openInEditor).not.toHaveBeenCalled();
  });

  it('app:openInEditor delegates to openInEditor with the path resolved against cwd', async () => {
    m.editor.openInEditor.mockResolvedValue(undefined);
    const args = { cwd: '/repos/a', filePath: 'src/x.ts', line: 3 };
    expect(await invoke('app:openInEditor', args)).toEqual({ success: true });
    expect(m.editor.openInEditor).toHaveBeenCalledWith(
      resolve('/repos/a', 'src/x.ts'),
      3,
      undefined,
    );
  });
});

describe('app IPC on channels', () => {
  it('app:clipboardWriteText rejects a malformed argument', () => {
    send('app:clipboardWriteText', 42);
    expect(m.clipboardWriteText).not.toHaveBeenCalled();
  });

  it('app:clipboardWriteText delegates to clipboard.writeText', () => {
    send('app:clipboardWriteText', 'hello');
    expect(m.clipboardWriteText).toHaveBeenCalledWith('hello');
  });

  it('app:showItemInFolder rejects a malformed argument', () => {
    send('app:showItemInFolder', 'relative/path');
    expect(m.showItemInFolder).not.toHaveBeenCalled();
  });

  it('app:showItemInFolder delegates to shell.showItemInFolder', () => {
    send('app:showItemInFolder', '/repos/a/file.ts');
    expect(m.showItemInFolder).toHaveBeenCalledWith('/repos/a/file.ts');
  });

  it('app:orchestratorAccessAnswer rejects a malformed answer', () => {
    send('app:orchestratorAccessAnswer', { id: 'a', allowed: 'yes' });
    expect(m.answerOrchestratorAccess).not.toHaveBeenCalled();
  });

  it('app:orchestratorAccessAnswer hands the answer to the control API', () => {
    send('app:orchestratorAccessAnswer', { id: 'a', allowed: true });
    expect(m.answerOrchestratorAccess).toHaveBeenCalledWith({ id: 'a', allowed: true });
  });

  it('app:setMenu rejects a malformed menu', () => {
    send('app:setMenu', {
      file: [{ id: 'tab.close', label: 'Close Tab', chord: 'Meta+w', enabled: true }],
      go: [],
    });
    expect(m.setAppMenu).not.toHaveBeenCalled();
  });

  it('app:setMenu hands the menu to main', () => {
    const chord = { meta: true, ctrl: false, alt: false, shift: false, key: 'w' };
    const menu = {
      file: [{ id: 'tab.close', label: 'Close Tab', chord, enabled: true }, { separator: true }],
      go: [{ id: 'view.files', label: 'Files', chord: null, enabled: false }],
    };
    send('app:setMenu', menu);
    expect(m.setAppMenu).toHaveBeenCalledWith(menu);
  });
});

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const m = vi.hoisted(() => {
  return {
    displayVersion: vi.fn(),
    showItemInFolder: vi.fn(),
    clipboardWriteText: vi.fn(),
    clipboardReadText: vi.fn(),
    availableFormats: vi.fn(),
    showOpenDialog: vi.fn(),
    getFocusedWindow: vi.fn(),
    readCommitAttribution: vi.fn(),
    editor: { availableIdes: vi.fn(), openInEditor: vi.fn(), openInIde: vi.fn() },
    detectRepo: vi.fn(),
    gitInit: vi.fn(),
    controlInfo: vi.fn(),
    probe: { installed: true, version: '2.2.0', path: '/bin/claude' },
    cli: {
      detectClaudeCli: vi.fn(),
      redetectClaudeCli: vi.fn(),
    },
    describeUnsupportedClaude: vi.fn(),
  };
});

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  shell: { showItemInFolder: m.showItemInFolder },
  clipboard: {
    writeText: m.clipboardWriteText,
    readText: m.clipboardReadText,
    availableFormats: m.availableFormats,
  },
  dialog: { showOpenDialog: m.showOpenDialog },
  BrowserWindow: { getFocusedWindow: m.getFocusedWindow },
}));
vi.mock('@main/services/appUpdate/displayVersion', () => ({ displayVersion: m.displayVersion }));
vi.mock('@main/services/claude/commitAttribution', () => ({
  readCommitAttribution: m.readCommitAttribution,
}));
vi.mock('@main/services/editor/externalEditor', () => m.editor);
vi.mock('@main/services/git/GitService', () => ({
  GitService: { detectRepo: m.detectRepo, init: m.gitInit },
}));
vi.mock('@main/services/claude/cliDetection', () => m.cli);
vi.mock('@main/services/claude/claudeCli', () => ({
  describeUnsupportedClaude: m.describeUnsupportedClaude,
  MIN_CLAUDE_VERSION: '2.1.0',
}));

import { ipcMain } from 'electron';
import { resolve } from 'path';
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
  // The control API's port, as main.ts passes it.
  registerAppIpc({ controlInfo: async () => m.controlInfo() });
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

  // app:showOpenDialog takes no arguments.
  it('app:showOpenDialog delegates to dialog.showOpenDialog', async () => {
    m.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/repos/a'] });
    expect(await invoke('app:showOpenDialog')).toEqual({ success: true, data: ['/repos/a'] });
    expect(m.showOpenDialog).toHaveBeenCalledWith({ properties: ['openDirectory'] });

    m.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await invoke('app:showOpenDialog')).toEqual({ success: true, data: [] });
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

  it('app:detectGit rejects a malformed argument', async () => {
    expect(await invoke('app:detectGit', 42)).toMatchObject(VALIDATION);
    expect(m.detectRepo).not.toHaveBeenCalled();
  });

  it('app:detectGit delegates to GitService.detectRepo', async () => {
    m.detectRepo.mockResolvedValue({ isGitRepo: true });
    expect(await invoke('app:detectGit', '/repos/a')).toEqual({
      success: true,
      data: { isGitRepo: true },
    });
    expect(m.detectRepo).toHaveBeenCalledWith('/repos/a');
  });

  it('git:init rejects a malformed argument', async () => {
    expect(await invoke('git:init', 42)).toMatchObject(VALIDATION);
    expect(m.gitInit).not.toHaveBeenCalled();
  });

  it('git:init delegates to GitService.init', async () => {
    m.gitInit.mockResolvedValue(undefined);
    expect(await invoke('git:init', '/repos/a')).toEqual({ success: true });
    expect(m.gitInit).toHaveBeenCalledWith('/repos/a');
  });

  it('app:getClaudeAttribution rejects a malformed argument', async () => {
    expect(await invoke('app:getClaudeAttribution', 42)).toMatchObject(VALIDATION);
    expect(m.readCommitAttribution).not.toHaveBeenCalled();
  });

  it('app:getClaudeAttribution delegates to readCommitAttribution', async () => {
    m.readCommitAttribution.mockResolvedValue('Made by me');
    expect(await invoke('app:getClaudeAttribution', '/repos/a')).toEqual({
      success: true,
      data: 'Made by me',
    });
    expect(m.readCommitAttribution).toHaveBeenCalledWith('/repos/a');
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

  it('app:detectClaude rejects a malformed argument', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const malformed of ['refresh', { refresh: 'yes' }]) {
      expect(await invoke('app:detectClaude', malformed)).toMatchObject({
        success: false,
        code: 'VALIDATION',
      });
    }
    expect(m.cli.detectClaudeCli).not.toHaveBeenCalled();
    expect(m.cli.redetectClaudeCli).not.toHaveBeenCalled();
  });

  it('app:detectClaude delegates to cliDetection.redetectClaudeCli', async () => {
    m.describeUnsupportedClaude.mockReturnValue(null);
    m.cli.detectClaudeCli.mockResolvedValue(m.probe);
    m.cli.redetectClaudeCli.mockResolvedValue(m.probe);
    expect(await invoke('app:detectClaude', { refresh: true })).toEqual({
      success: true,
      data: {
        ...m.probe,
        minVersion: '2.1.0',
        supported: true,
        unsupportedReason: null,
      },
    });
    expect(m.cli.redetectClaudeCli).toHaveBeenCalled();
    expect(m.cli.detectClaudeCli).not.toHaveBeenCalled();
    expect(m.describeUnsupportedClaude).toHaveBeenCalledWith(m.probe);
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
});

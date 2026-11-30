import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';

const m = vi.hoisted(() => {
  const execFileAsync = vi.fn();
  // promisify(execFile) picks up this symbol, so the handlers' execFileAsync is our mock.
  const execFile = Object.assign(vi.fn(), {
    [Symbol.for('nodejs.util.promisify.custom')]: execFileAsync,
  });
  return {
    app: { isPackaged: true, getVersion: vi.fn() },
    openExternal: vi.fn(),
    showItemInFolder: vi.fn(),
    clipboardWriteText: vi.fn(),
    clipboardReadText: vi.fn(),
    availableFormats: vi.fn(),
    showOpenDialog: vi.fn(),
    getFocusedWindow: vi.fn(),
    execFile,
    execFileAsync,
    existsSync: vi.fn(),
    readFileSync: vi.fn(),
    claudeUserSettingsFile: vi.fn(),
    detectRepo: vi.fn(),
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
  app: m.app,
  shell: { openExternal: m.openExternal, showItemInFolder: m.showItemInFolder },
  clipboard: {
    writeText: m.clipboardWriteText,
    readText: m.clipboardReadText,
    availableFormats: m.availableFormats,
  },
  dialog: { showOpenDialog: m.showOpenDialog },
  BrowserWindow: { getFocusedWindow: m.getFocusedWindow },
}));
vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('child_process')>()),
  execFile: m.execFile,
}));
vi.mock('fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs')>()),
  existsSync: m.existsSync,
  readFileSync: m.readFileSync,
}));
vi.mock('@main/services/claude/claudePaths', () => ({
  claudeUserSettingsFile: m.claudeUserSettingsFile,
}));
vi.mock('@main/services/git/GitService', () => ({ GitService: { detectRepo: m.detectRepo } }));
vi.mock('@main/services/claude/cliDetection', () => m.cli);
vi.mock('@main/services/claude/claudeCli', () => ({
  describeUnsupportedClaude: m.describeUnsupportedClaude,
  MIN_CLAUDE_VERSION: '2.1.0',
}));

import { ipcMain } from 'electron';
import { join, resolve } from 'path';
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
  m.app.isPackaged = true;
  m.getFocusedWindow.mockReturnValue(null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('app IPC handle channels', () => {
  // app:getVersion takes no arguments.
  it('app:getVersion delegates to app.getVersion', async () => {
    m.app.getVersion.mockReturnValue('1.2.3');
    expect(await invoke('app:getVersion')).toBe('1.2.3');
    expect(m.app.getVersion).toHaveBeenCalled();
  });

  it('app:openExternal rejects a malformed argument', async () => {
    expect(await invoke('app:openExternal', 42)).toMatchObject({
      success: false,
      code: 'VALIDATION',
    });
    expect(m.openExternal).not.toHaveBeenCalled();
  });

  it('app:openExternal answers a failed open instead of throwing', async () => {
    m.openExternal.mockRejectedValue(new Error('no handler for the scheme'));
    expect(await invoke('app:openExternal', 'https://example.com')).toEqual({
      success: false,
      error: 'no handler for the scheme',
      code: 'UNKNOWN',
    });
  });

  it.each(['http://example.com', 'https://example.com/a?b#c'])(
    'app:openExternal opens a web link (%s)',
    async (url) => {
      m.openExternal.mockResolvedValue(undefined);
      expect(await invoke('app:openExternal', url)).toEqual({ success: true });
      expect(m.openExternal).toHaveBeenCalledWith(url);
    },
  );

  // A terminal's OSC 8 link is any program's output: only a web link may leave.
  it.each([
    'file:///Applications/Calculator.app',
    'smb://attacker.example/share',
    'javascript:alert(1)',
    'cursor://file/etc/passwd',
    'not a url',
  ])('app:openExternal refuses %s and never opens it', async (url) => {
    expect(await invoke('app:openExternal', url)).toMatchObject({
      success: false,
      error: expect.stringContaining('not a web link'),
      code: 'VALIDATION',
    });
    expect(m.openExternal).not.toHaveBeenCalled();
  });

  // app:clipboardReadText takes no arguments.
  it('app:clipboardReadText delegates to clipboard.readText', async () => {
    m.clipboardReadText.mockReturnValue('copied');
    expect(await invoke('app:clipboardReadText')).toBe('copied');
    expect(m.clipboardReadText).toHaveBeenCalled();
  });

  // app:clipboardHasImage takes no arguments.
  it('app:clipboardHasImage delegates to clipboard.availableFormats', async () => {
    m.availableFormats.mockReturnValue(['text/plain', 'image/png']);
    expect(await invoke('app:clipboardHasImage')).toBe(true);
    m.availableFormats.mockReturnValue(['text/plain']);
    expect(await invoke('app:clipboardHasImage')).toBe(false);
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
    expect(m.execFileAsync).not.toHaveBeenCalled();
  });

  it('git:init delegates to execFile git init', async () => {
    m.execFileAsync.mockResolvedValue({ stdout: '', stderr: '' });
    expect(await invoke('git:init', '/repos/a')).toEqual({ success: true, data: null });
    expect(m.execFileAsync).toHaveBeenCalledWith('git', ['init'], {
      cwd: '/repos/a',
      timeout: 10000,
    });
  });

  it('app:getClaudeAttribution rejects a malformed argument', async () => {
    expect(await invoke('app:getClaudeAttribution', 42)).toMatchObject(VALIDATION);
    expect(m.readFileSync).not.toHaveBeenCalled();
  });

  it('app:getClaudeAttribution delegates to readFileSync', async () => {
    m.existsSync.mockReturnValue(true);
    m.readFileSync.mockReturnValue(JSON.stringify({ attribution: { commit: 'Made by me' } }));
    expect(await invoke('app:getClaudeAttribution', '/repos/a')).toEqual({
      success: true,
      data: 'Made by me',
    });
    expect(m.readFileSync).toHaveBeenCalledWith(
      join('/repos/a', '.claude', 'settings.json'),
      'utf-8',
    );

    // No project path: falls back to the global settings file.
    m.claudeUserSettingsFile.mockReturnValue('/home/u/.claude/settings.json');
    m.readFileSync.mockReturnValue('{}');
    expect(await invoke('app:getClaudeAttribution')).toEqual({ success: true, data: null });
    expect(m.readFileSync).toHaveBeenLastCalledWith('/home/u/.claude/settings.json', 'utf-8');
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
    expect(m.execFileAsync).not.toHaveBeenCalled();
  });

  it('app:openInIDE delegates to execFile with the custom command', async () => {
    m.existsSync.mockReturnValue(true);
    m.execFileAsync.mockResolvedValue({ stdout: '', stderr: '' });
    const args = {
      folderPath: '/repos/a',
      ide: 'custom',
      customCommand: { path: '/bin/ide', args: ['--open', '{path}'] },
    };
    expect(await invoke('app:openInIDE', args)).toEqual({ success: true, data: null });
    expect(m.execFileAsync).toHaveBeenCalledWith('/bin/ide', ['--open', '/repos/a']);
  });

  // app:detectAvailableIDEs takes no arguments.
  it('app:detectAvailableIDEs delegates to detectIdes', async () => {
    // existsSync covers macOS, the `which` probe covers Linux.
    m.existsSync.mockReturnValue(true);
    m.execFileAsync.mockResolvedValue({ stdout: '/usr/bin/ide\n', stderr: '' });
    expect(await invoke('app:detectAvailableIDEs')).toEqual({
      success: true,
      data: [
        { id: 'cursor', label: 'Cursor' },
        { id: 'vscode', label: 'VS Code' },
        { id: 'windsurf', label: 'Windsurf' },
        { id: 'antigravity', label: 'Antigravity' },
        { id: 'zed', label: 'Zed' },
      ],
    });
  });

  it('app:openInEditor rejects a malformed argument', async () => {
    expect(await invoke('app:openInEditor', { cwd: '/repos/a' })).toMatchObject(VALIDATION);
    expect(m.execFileAsync).not.toHaveBeenCalled();
  });

  it('app:openInEditor delegates to execFile with the detected editor', async () => {
    // The editor is cached per module after the first call, so this is the only test that sets it.
    vi.stubEnv('VISUAL', 'vim');
    m.existsSync.mockReturnValue(true);
    m.execFileAsync.mockResolvedValue({ stdout: '', stderr: '' });
    const args = { cwd: '/repos/a', filePath: 'src/x.ts', line: 3 };
    expect(await invoke('app:openInEditor', args)).toEqual({ success: true, data: null });
    expect(m.execFileAsync).toHaveBeenCalledWith('vim', [resolve('/repos/a', 'src/x.ts')]);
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

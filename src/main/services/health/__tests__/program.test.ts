import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { programOf } from '../program';

const dir = mkdtempSync(path.posix.join(tmpdir(), 'dash-program-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const app = (name: string) => ({ name, isApp: true });
const plain = (name: string) => ({ name, isApp: false });

describe('programOf', () => {
  it.each([
    ['/Applications/Docker.app/Contents/MacOS/com.docker.backend services', app('Docker')],
    ['/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal', app('Terminal')],
    ['/repo/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .', plain('Electron')],
    [
      '/Applications/Xcode.app/Contents/Developer/Python.app/Contents/MacOS/Python x.py',
      plain('Python'),
    ],
    ['node x.js --browser /Applications/Safari.app/Contents/MacOS/Safari', plain('node')],
    ['/usr/local/bin/python3 -m http.server', plain('python3')],
    ['', plain('')],
    ['C:\\Program Files\\nodejs\\node.exe C:\\app\\tool.exe', plain('node')],
    ['"C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe" -c "x"', plain('bash')],
    ['\\\\?\\C:\\Windows\\system32\\conhost.exe --headless', plain('conhost')],
    ['\\??\\C:\\Windows\\system32\\conhost.exe 0x4', plain('conhost')],
    ['rg --ant-search-server', plain('rg')],
  ])('%s', (command, program) => {
    expect(programOf(command)).toEqual(program);
  });

  // Windows' own paths don't start with a slash.
  it.skipIf(process.platform === 'win32')('takes a path with spaces whole, by the disk', () => {
    for (const file of [
      'Application Support/bin/server',
      'Applications/JetBrains Toolbox/My IDE.app/Contents/MacOS/My IDE',
    ]) {
      mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
      writeFileSync(path.join(dir, file), '');
    }
    expect(programOf(`${dir}/Application Support/bin/server --port 3000`)).toEqual(plain('server'));
    expect(
      programOf(
        `${dir}/Applications/JetBrains Toolbox/My IDE.app/Contents/MacOS/My IDE /my/project`,
      ),
    ).toEqual(app('My IDE'));
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { availableIdes, openInEditor, openInIde } from '../externalEditor';

let tmp: string;
let file: string;
let out: string;

/** An executable that writes its arguments, one per line, to `out`. */
function recorder(at: string): string {
  fs.mkdirSync(path.dirname(at), { recursive: true });
  const script = `#!/bin/sh\nprintf '%s\\n' "$@" > '${out}.tmp' && mv '${out}.tmp' '${out}'\n`;
  fs.writeFileSync(at, script, { mode: 0o755 });
  return at;
}

async function recorded(): Promise<string[]> {
  await vi.waitFor(() => expect(fs.existsSync(out)).toBe(true));
  return fs.readFileSync(out, 'utf-8').trimEnd().split('\n');
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'external-editor-'));
  file = path.join(tmp, 'x.ts');
  out = path.join(tmp, 'args.txt');
  fs.writeFileSync(file, '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe.skipIf(windowsLacks('shell scripts it can start by path'))('openInEditor', () => {
  it('runs $VISUAL as a command line, words and all, with the location for a goto editor', async () => {
    const code = recorder(path.join(tmp, 'bin', 'code'));
    vi.stubEnv('VISUAL', `${code} --wait`);
    await openInEditor(file, 3, 4);
    expect(await recorded()).toEqual(['--wait', '-g', `${file}:3:4`]);
  });

  it('runs a value with quotes as a shell would, and gives any other editor the file', async () => {
    const editor = recorder(path.join(tmp, 'my editor', 'edit'));
    vi.stubEnv('VISUAL', '');
    vi.stubEnv('EDITOR', `'${editor}' -n`);
    await openInEditor(file, 3);
    expect(await recorded()).toEqual(['-n', file]);
  });

  it('runs a value naming a program whole, spaces and all', async () => {
    const editor = recorder(path.join(tmp, 'my editor', 'edit'));
    vi.stubEnv('VISUAL', editor);
    await openInEditor(file);
    expect(await recorded()).toEqual([file]);
  });

  it('skips a terminal editor for one on PATH', async () => {
    const bin = path.join(tmp, 'bin');
    recorder(path.join(bin, 'code'));
    vi.stubEnv('VISUAL', '');
    vi.stubEnv('EDITOR', 'vim');
    vi.stubEnv('PATH', `${bin}:/bin:/usr/bin`);
    await openInEditor(file, 2);
    expect(await recorded()).toEqual(['-g', `${file}:2`]);
  });

  it('fails when the editor exits with a failure at once', async () => {
    vi.stubEnv('VISUAL', 'exit 3;');
    await expect(openInEditor(file)).rejects.toMatchObject({ code: 'UNAVAILABLE' });
  });
});

describe.skipIf(windowsLacks('shell scripts it can start by path'))('openInIde', () => {
  it('runs a custom IDE with the folder in place of {path}', async () => {
    const ide = recorder(path.join(tmp, 'bin', 'ide'));
    await openInIde(tmp, 'custom', { path: ide, args: ['--open', '{path}'] });
    expect(await recorded()).toEqual(['--open', tmp]);
  });
});

describe('what is not there', () => {
  it('openInEditor refuses a file that is not there', async () => {
    await expect(openInEditor(path.join(tmp, 'gone.ts'))).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  it('openInIde refuses a missing folder, a missing custom IDE and an unset one', async () => {
    const custom = { path: path.join(tmp, 'nope'), args: [] };
    await expect(openInIde(path.join(tmp, 'gone'))).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(openInIde(tmp, 'custom', custom)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(openInIde(tmp, 'custom')).rejects.toMatchObject({ code: 'VALIDATION' });
  });
});

describe.runIf(process.platform === 'linux')('availableIdes', () => {
  it('lists the IDEs whose command is on PATH, in preference order', () => {
    const bin = path.join(tmp, 'bin');
    recorder(path.join(bin, 'zed'));
    recorder(path.join(bin, 'cursor'));
    vi.stubEnv('PATH', bin);
    expect(availableIdes()).toEqual([
      { id: 'cursor', label: 'Cursor' },
      { id: 'zed', label: 'Zed' },
    ]);
  });
});

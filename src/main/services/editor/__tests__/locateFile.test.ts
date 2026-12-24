import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import { locateFile } from '../locateFile';

let root: string;
const at = (...names: string[]) => path.join(root, ...names);
const write = (...names: string[]) => {
  fs.mkdirSync(path.dirname(at(...names)), { recursive: true });
  fs.writeFileSync(at(...names), 'x');
  return { found: 'file', path: at(...names) };
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-locate-'));
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('locateFile', () => {
  it('finds a relative path in the first folder that has it', async () => {
    const own = write('task', 'src', 'a.ts');
    const nearer = write('task', 'pkg', 'src', 'b.ts');
    write('task', 'src', 'b.ts');
    const from = [at('task', 'pkg'), at('task')];
    expect(await locateFile('src/a.ts', from)).toEqual(own);
    expect(await locateFile('src/b.ts', from)).toEqual(nearer);
  });

  it('finds an absolute path, and one from the home folder', async () => {
    const file = write('home', 'notes', 'a.md');
    // What `os.homedir` reads: the first off Windows, the second on it.
    vi.stubEnv('HOME', at('home'));
    vi.stubEnv('USERPROFILE', at('home'));
    expect(await locateFile(at('home', 'notes', 'a.md'), ['/elsewhere'])).toEqual(file);
    expect(await locateFile('~/notes/a.md', ['/elsewhere'])).toEqual(file);
  });

  it('reads a mention and a git diff path as the file, the path as written first', async () => {
    const file = write('src', 'a.ts');
    expect(await locateFile('@src/a.ts', [root])).toEqual(file);
    expect(await locateFile('b/src/a.ts', [root])).toEqual(file);
    const literal = write('b', 'src', 'a.ts');
    expect(await locateFile('b/src/a.ts', [root])).toEqual(literal);
  });

  describe('a network share, on Windows', () => {
    pinPlatform('win32');
    const refusal = /network share/;

    it("isn't looked for when no folder is on that computer", async () => {
      await expect(locateFile('\\\\elsewhere\\share\\a.ts', [root])).rejects.toThrow(refusal);
      await expect(
        locateFile('\\\\elsewhere\\share\\a.ts', ['\\\\localhost\\app']),
      ).rejects.toThrow(refusal);
    });

    it('is looked for when one is', async () => {
      const outcome = await locateFile('\\\\LOCALHOST\\none\\a.ts', [
        root,
        '\\\\localhost\\none',
      ]).then(
        ({ found }) => found,
        String, // Windows' own error for a share that isn't there
      );
      expect(outcome).not.toMatch(refusal);
    });
  });

  it('says a folder is one, and that a missing path or one through a file is nothing', async () => {
    write('src', 'a.ts');
    expect(await locateFile('src', [root])).toEqual({ found: 'folder' });
    expect(await locateFile('src/gone.ts', [root])).toEqual({ found: 'nothing' });
    expect(await locateFile('src/a.ts/b.ts', [root])).toEqual({ found: 'nothing' });
  });
});

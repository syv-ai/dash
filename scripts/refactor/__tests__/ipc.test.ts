import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const IPC = resolve(__dirname, '../ipc.mjs');
const ASSERT = resolve(__dirname, '../assert-mechanical.mjs');

let tree: string;
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], {
    cwd: tree,
    encoding: 'utf8',
  });
const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(tree, rel)), { recursive: true });
  writeFileSync(join(tree, rel), text);
};
const read = (rel: string) => readFileSync(join(tree, rel), 'utf8');
const node = (script: string, ...args: string[]) =>
  spawnSync(process.execPath, [script, ...args], { cwd: tree, encoding: 'utf8' });
const commit = (message: string) => {
  git('add', '-A');
  git('commit', '-qm', message);
};

const STORE = 'src/renderer/state/store.ts';
const ENGINE = 'src/renderer/engine/session.ts';

beforeEach(() => {
  tree = mkdtempSync(join(tmpdir(), 'dash-ipc-'));
  git('init', '-q');
  put('.prettierrc', JSON.stringify({ singleQuote: true, printWidth: 100 }));
  put('src/renderer/platform/index.ts', 'export const ipc = () => window.electronAPI;\n');
  put(
    STORE,
    "import { toast } from '@renderer/platform';\n" +
      'export const load = () => window.electronAPI.getProjects().then(toast);\n',
  );
  put(
    ENGINE,
    "import type { X } from './x';\n" +
      'export function send(x: X) {\n  const api = window.electronAPI;\n  api.ptyInput(x);\n}\n',
  );
  commit('base');
  git('tag', 'base');
});

afterEach(() => rmSync(tree, { recursive: true, force: true }));

describe('ipc.mjs', () => {
  it('rewrites calls and bare reads, merging or adding the import', () => {
    const r = node(IPC, 'src/renderer');
    expect(r.stderr).toBe('');
    expect(read(STORE)).toBe(
      "import { toast, ipc } from '@renderer/platform';\n" +
        'export const load = () => ipc().getProjects().then(toast);\n',
    );
    expect(read(ENGINE)).toContain("import { ipc } from '@renderer/platform';");
    expect(read(ENGINE)).toContain('const api = ipc();');
    expect(read('src/renderer/platform/index.ts')).toContain('window.electronAPI');
  });

  it('refuses a write to window.electronAPI', () => {
    put(STORE, 'window.electronAPI = {} as never;\n');
    const r = node(IPC, STORE);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('writes window.electronAPI');
  });

  it('refuses a file that binds ipc by destructuring', () => {
    put(
      STORE,
      'const { ipc } = { ipc: 1 };\nexport const f = () => [ipc, window.electronAPI.x()];\n',
    );
    const r = node(IPC, STORE);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('already binds `ipc`');
  });
});

/** Ways a file binds its own `ipc`, each shadowing the platform import. */
const OWN_IPC = {
  'a local const': 'const ipc = 1;',
  'a destructured const': 'const { ipc } = { ipc: 1 };',
  'a renamed destructured const': 'const { a: ipc } = { a: 1 };',
  'an array pattern': 'const [ipc] = [1];',
};

describe('assert-mechanical.mjs --ipc', () => {
  it('passes the codemod’s output', () => {
    node(IPC, 'src/renderer');
    commit('sweep');
    const r = node(ASSERT, '--ipc', 'base..HEAD');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('fails any other change and names the line', () => {
    node(IPC, 'src/renderer');
    put(ENGINE, read(ENGINE).replace('api.ptyInput(x)', 'api.ptyKill(x)'));
    commit('sweep');
    const r = node(ASSERT, '--ipc', 'base..HEAD');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`${ENGINE}:5: not an ipc() rewrite`);
  });

  it('fails an import change other than ipc', () => {
    node(IPC, 'src/renderer');
    put(STORE, read(STORE).replace('{ toast, ipc }', '{ toast, ipc, confirm }'));
    commit('sweep');
    const r = node(ASSERT, '--ipc', 'base..HEAD');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(`${STORE}: imports changed`);
  });

  it.each(Object.entries(OWN_IPC))(
    'fails a rewrite under %s, which shadows the import',
    (_, own) => {
      const body = (call: string) =>
        `export function load() {\n  ${own}\n  return [ipc, ${call}.getProjects()];\n}\n`;
      put(STORE, body('window.electronAPI'));
      commit('own ipc');
      git('tag', '-f', 'base');
      put(STORE, `import { ipc } from '@renderer/platform';\n${body('ipc()')}`);
      commit('sweep');
      const r = node(ASSERT, '--ipc', 'base..HEAD');
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(`${STORE}: declares its own \`ipc\``);
    },
  );
});

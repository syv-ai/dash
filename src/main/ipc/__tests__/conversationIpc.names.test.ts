import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { SessionNames } from '@shared/slashCommands';

/* What `/` and `@` can name in a task's session, by the account it runs on. */

const h = vi.hoisted(() => ({
  root: '',
  handle: vi.fn<(channel: string, handler: (...args: unknown[]) => unknown) => void>(),
}));
vi.mock('electron', () => ({
  app: { getPath: () => h.root, on: vi.fn() },
  ipcMain: { handle: h.handle, on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('@main/claudeContract/driftReporter', () => ({
  reportFindings: vi.fn(),
  reportDrift: vi.fn(),
}));
vi.mock('@main/services/conversation', () => ({}));
vi.mock('@main/db', () => ({
  databaseService: {
    getAccounts: () => [{ id: 'work', name: 'Work', configDir: path.join(h.root, 'work') }],
    getTask: (id: string) => ({
      id,
      path: path.join(h.root, 'repo'),
      sessionHome: id,
      extraArgs: null,
    }),
  },
}));

import { accountsService } from '@main/services/claude';
import { registerConversationIpc } from '../conversationIpc';

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(h.root, file)), { recursive: true });
  fs.writeFileSync(path.join(h.root, file), text);
};

beforeAll(() => {
  h.root = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-names-'));
  vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(h.root, 'default'));
  vi.stubEnv('CLAUDE_CODE_PLUGIN_CACHE_DIR', undefined);
  for (const account of ['default', 'work']) {
    write(`${account}/commands/${account}-command.md`, 'Do it.');
    write(`${account}/agents/a.md`, `---\nname: ${account}-agent\n---\nPrompt.`);
    write(`plugins/${account}/commands/go.md`, 'Go.');
    const install = { scope: 'user', installPath: path.join(h.root, 'plugins', account) };
    const plugins = { [`${account}-plugin@m`]: [install] };
    write(`${account}/plugins/installed_plugins.json`, JSON.stringify({ version: 2, plugins }));
    const enabledPlugins = { [`${account}-plugin@m`]: true };
    write(`${account}/settings.json`, JSON.stringify({ enabledPlugins }));
  }
  accountsService.start();
  registerConversationIpc();
});
afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(h.root, { recursive: true, force: true });
});

it.each(['default', 'work'])("lists what the task's own account has: %s", async (account) => {
  const handler = h.handle.mock.calls.find(([channel]) => channel === 'conversation:names')![1];
  const answer = (await handler({}, { taskId: account })) as { data: SessionNames };
  const own = (names: { name: string; source: string }[]) =>
    names.filter(({ source }) => source !== 'builtin').map(({ name }) => name);
  expect(own(answer.data.commands)).toEqual([`${account}-command`, `${account}-plugin:go`]);
  expect(own(answer.data.agents)).toEqual([`${account}-agent`]);
});

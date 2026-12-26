import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { SessionNames, SlashCommand } from '@shared/slashCommands';

/* What `/` and `@` can name in a task's session, by the account it runs on. */

const h = vi.hoisted(() => ({
  root: '',
  told: null as SlashCommand[] | null,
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
vi.mock('@main/services/conversation', () => ({
  liveConversations: { commandsOf: () => h.told },
}));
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

const namesOf = async (taskId: string) => {
  const handler = h.handle.mock.calls.find(([channel]) => channel === 'conversation:names')![1];
  return ((await handler({}, { taskId })) as { data: SessionNames }).data;
};

it.each(['default', 'work'])("lists what the task's own account has: %s", async (account) => {
  const data = await namesOf(account);
  const own = (names: { name: string; source: string }[]) =>
    names.filter(({ source }) => source !== 'builtin').map(({ name }) => name);
  expect(own(data.commands)).toEqual([`${account}-command`, `${account}-plugin:go`]);
  expect(own(data.agents)).toEqual([`${account}-agent`]);
});

it('lists only what the session said it has, once it did, in the words of its menu', async () => {
  h.told = [
    { name: 'srv:greet (MCP)', description: 'Greets', source: 'mcp' },
    { name: 'dataviz', description: 'A page of words for Claude', source: 'builtin' },
  ];
  const { commands, agents } = await namesOf('work');
  expect(commands.map(({ name }) => name)).toEqual(['dataviz', 'srv:greet (MCP)']);
  expect(commands[0]!.description).toBe('Chart and dashboard design guidance');
  expect(agents.map(({ name }) => name)).toContain('work-agent');
  h.told = null;
});

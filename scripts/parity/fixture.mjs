// One scenario's world: a config folder, a git project, stubs for what would
// reach the person's desktop, and one background session, all under a temp
// folder. No account is needed, and none of it touches ~/.claude.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, sleep } from '../instance/process.mjs';
import { startMockApi } from './mockApi.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const API_KEY = 'parity-fake-key-00000';
export const SESSION_NAME = 'parity session';
const STUBS = ['open', 'xdg-open', 'code', 'cursor', 'pbcopy', 'pbpaste', 'osascript', 'editor'];
const NOWHERE = 'http://127.0.0.1:9';
const PLUGINS = 9;
// The session's own background service exits 5 s after its last session.
const SERVICE_EXIT_MS = 20_000;

const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value));

/** Dash's own mod, given to a session as Dash gives it (`liveMod.ts`), the mock API in Dash's place. */
function dashModEnv(root, apiUrl) {
  const mod = join(root, 'claude-mod');
  cpSync(join(ROOT, 'claude-mod'), mod, { recursive: true });
  const portFile = join(root, 'port');
  writeFileSync(portFile, new URL(apiUrl).port);
  return {
    CLAUDE_CODE_PLUGIN_DIRS: mod,
    DASH_LIVE_PORT_FILE: portFile,
    DASH_LIVE_TASK: 'parity',
    DASH_LIVE_TOKEN: 'parity',
  };
}

function writeWorld(root, apiUrl, dashMod) {
  const at = { root, project: join(root, 'project'), config: join(root, 'config') };
  const stubs = join(root, 'stubs');
  for (const dir of [at.project, at.config, stubs]) mkdirSync(dir);
  for (const name of STUBS) writeFileSync(join(stubs, name), '#!/bin/sh\n', { mode: 0o755 });
  const git = (...args) => execFileSync('git', args, { cwd: at.project, stdio: 'ignore' });
  writeFileSync(join(at.project, 'a.txt'), 'hello\n');
  git('init', '-b', 'main');
  git('add', '.');
  git(
    ...['-c', 'user.name=parity', '-c', 'user.email=parity@example.com'],
    ...['-c', 'commit.gpgsign=false', 'commit', '-m', 'init'],
  );
  writeJson(join(at.config, '.claude.json'), {
    hasCompletedOnboarding: true,
    customApiKeyResponses: { approved: [API_KEY.slice(-20)], rejected: [] },
    projects: { [at.project]: { hasTrustDialogAccepted: true } },
    mcpServers: {
      parity: { type: 'stdio', command: process.execPath, args: [join(HERE, 'mcpServer.mjs')] },
    },
  });
  // Nothing but the mock is reachable: the plugin catalogue Claude Code downloads
  // changes daily, and a recording should not depend on the network.
  const network = {
    ANTHROPIC_BASE_URL: apiUrl,
    HTTPS_PROXY: NOWHERE,
    HTTP_PROXY: NOWHERE,
    NO_PROXY: '127.0.0.1',
    // Its download gets past the proxy above.
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
  };
  writeJson(join(at.config, 'settings.json'), { env: network });
  // A copy, as Claude Code writes its type files into the mod's folder.
  const mod = join(root, 'mod');
  cpSync(join(HERE, 'mod'), mod, { recursive: true });
  const settings = join(root, 'task-settings.json');
  writeJson(settings, {
    axScreenReader: true,
    env: { ...network, ...(dashMod && dashModEnv(root, apiUrl)) },
    worktree: { bgIsolation: 'none' },
  });
  const inherited = Object.entries(process.env).filter(
    ([name]) => !/^(CLAUDE|DASH|ANTHROPIC)/.test(name),
  );
  const env = {
    ...Object.fromEntries(inherited),
    CLAUDE_CONFIG_DIR: at.config,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    DISABLE_AUTOUPDATER: '1',
    ANTHROPIC_API_KEY: API_KEY,
    ...network,
    EDITOR: join(stubs, 'editor'),
    VISUAL: join(stubs, 'editor'),
    PATH: `${stubs}:${process.env.PATH}`,
    TERM: 'xterm-256color',
    COLORTERM: 'truecolor',
  };
  return { ...at, settings, mod, env };
}

/** Two skills of the person's, and a marketplace with more plugins than the list shows at once. */
function writeExtras({ root, config }) {
  for (const name of ['alpha', 'beta']) {
    const dir = join(config, 'skills', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: Skill ${name}\n---\n`);
  }
  const names = Array.from({ length: PLUGINS }, (_, i) => `plugin-${i + 1}`);
  const market = join(root, 'market');
  const manifest = (dir, file, value) => {
    mkdirSync(join(dir, '.claude-plugin'), { recursive: true });
    writeJson(join(dir, '.claude-plugin', file), value);
  };
  manifest(market, 'marketplace.json', {
    name: 'parity-market',
    owner: { name: 'parity' },
    plugins: names.map((name) => ({ name, source: `./${name}`, description: `About ${name}` })),
  });
  for (const name of names) manifest(join(market, name), 'plugin.json', { name });
  return market;
}

const isRunning = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

/** End a session in a terminal: it has no id to stop it by, and writes to its folder until it is gone. */
async function endInteractive(pid) {
  if (isRunning(pid)) process.kill(pid, 'SIGTERM');
  const deadline = Date.now() + SERVICE_EXIT_MS;
  while (isRunning(pid)) {
    if (Date.now() > deadline)
      throw new Error(`Session ${pid} is still running; its folder is kept.`);
    await sleep(100);
  }
}

async function serviceGone(config) {
  const deadline = Date.now() + SERVICE_EXIT_MS;
  const log = join(config, 'daemon.log');
  while (Date.now() < deadline) {
    if (/shutting down/.test(readFileSync(log, 'utf8'))) return;
    await sleep(250);
  }
  throw new Error(`The background service of ${config} is still running; its folder is kept.`);
}

/** Fixtures not yet closed, for a run that is stopped. */
const open = new Set();

/** Stop every session still open and remove their folders. */
export const closeAll = () => Promise.allSettled([...open].map((close) => close()));

/** Start a session in a new world; `close` stops it and removes the folder. */
export async function startFixture({
  claude,
  mode = 'manual',
  extras = false,
  dashMod = false,
  onLists,
}) {
  const root = realpathSync(mkdtempSync('/tmp/dash-parity-'));
  const posts = [];
  const api = await startMockApi({
    project: join(root, 'project'),
    onLists,
    onPost: (post) => posts.push(post),
  });
  const world = writeWorld(root, api.url, dashMod);
  const run = (...args) =>
    execFileSync(claude, args, { cwd: world.project, env: world.env, encoding: 'utf8' });
  const end = async () => {
    // Asked for by listing, as a start that failed may have left one unnamed.
    const sessions = JSON.parse(run('agents', '--json'));
    // Those first: one can have been started inside a background session.
    const inTerminals = sessions.filter(({ id }) => !id);
    await Promise.all(inTerminals.map(({ pid }) => endInteractive(pid)));
    const inBackground = sessions.filter(({ id }) => id);
    for (const { id } of inBackground) run('stop', id);
    if (inBackground.length) await serviceGone(world.config);
    api.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  };
  let ending = null;
  const close = () => (ending ??= end().finally(() => open.delete(close)));
  open.add(close);
  try {
    if (extras) run('plugin', 'marketplace', 'add', writeExtras(world));
    const printed = run(
      ...['--bg', '--name', SESSION_NAME, '--settings', world.settings],
      ...['--plugin-dir', world.mod, '--permission-mode', mode, 'say hi'],
    );
    const id = printed.match(/backgrounded · ([0-9a-f]{8})/)?.[1];
    if (!id) throw new Error(`No session started: ${printed}`);
    return { ...world, id, posts, close };
  } catch (error) {
    await close();
    throw error;
  }
}

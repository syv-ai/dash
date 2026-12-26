import { afterEach, expect, it, vi } from 'vitest';
import * as os from 'os';
import { pinPlatform } from '@shared/__tests__/helpers/platform';

/* What Dash runs to sign an account in, and to ask who is, by the environment `claude` gets. */

vi.mock('electron', () => ({ app: { getPath: () => '/u' }, BrowserWindow: {} }));
vi.mock('@main/services/claude/claudeCli', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findClaudePath: async () => '/bin/claude',
}));
const spawn = vi.hoisted(() => vi.fn());
vi.mock('../PtyRegistry', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ptyRegistry: { adopt: async () => false, spawn, onRemoved: () => {} },
}));
const cli = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('@main/utils/cliExec', () => ({ execCli: cli.run }));
const report = vi.hoisted(() => vi.fn());
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: report }));

import { accountsService, DEFAULT_HOME, readAccountSignIn } from '@main/services/claude';
import { databaseService } from '@main/db';
import { startSignIn } from '../signInPty';

pinPlatform('linux');
afterEach(() => vi.restoreAllMocks());

const secondHome = () => {
  vi.spyOn(databaseService, 'getAccounts').mockReturnValue([
    { id: 'two', name: 'Work', configDir: '/srv/two' },
  ]);
  accountsService.start();
  return accountsService.home('two')!;
};
const pane = { cols: 80, rows: 24, owner: {} as never };

it("runs Claude Code's own sign-in in the account's folder, and the default one in none", async () => {
  vi.stubEnv('CLAUDE_CONFIG_DIR', undefined);
  await startSignIn(secondHome(), pane);
  await startSignIn(DEFAULT_HOME, pane);
  const [second, own] = spawn.mock.calls.map(([options]) => options);
  expect(second).toMatchObject({
    id: 'signIn:two',
    file: '/bin/claude',
    args: ['auth', 'login'],
    cwd: os.homedir(),
    env: { CLAUDE_CONFIG_DIR: '/srv/two' },
  });
  expect(own.env.CLAUDE_CONFIG_DIR).toBeUndefined();
  vi.unstubAllEnvs();
});

it('asks who is signed in there, and prints or reports none of it', async () => {
  const printed = (['log', 'info', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  const status = {
    loggedIn: true,
    authMethod: 'claude.ai',
    loginExpiresAt: null,
    configDirectory: '/srv/two',
    email: 'me@example.com',
  };
  cli.run.mockResolvedValue({ stdout: JSON.stringify(status), stderr: '' });
  expect(await readAccountSignIn(secondHome())).toEqual({
    signedIn: true,
    email: 'me@example.com',
  });
  expect(cli.run.mock.calls[0]![2].env.CLAUDE_CONFIG_DIR).toBe('/srv/two');
  cli.run.mockRejectedValue(
    Object.assign(new Error('exit 1'), { code: 1, stdout: '{"loggedIn":false}' }),
  );
  expect(await readAccountSignIn(secondHome())).toEqual({ signedIn: false, email: null });
  cli.run.mockRejectedValue(Object.assign(new Error('timed out'), { killed: true }));
  await expect(readAccountSignIn(secondHome())).rejects.toThrow(/did not say/);
  const said = JSON.stringify([report.mock.calls, ...printed.map((p) => p.mock.calls)]);
  expect(said).not.toContain('me@example.com');
  expect(said).not.toContain('/srv/two');
});

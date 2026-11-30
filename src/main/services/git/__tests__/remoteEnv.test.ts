import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { envForGit, remoteEnv } from '../remoteEnv';

let plain: string;
let configured: string;

beforeAll(() => {
  plain = mkdtempSync(path.join(tmpdir(), 'dash-remoteenv-'));
  configured = mkdtempSync(path.join(tmpdir(), 'dash-remoteenv-'));
  for (const dir of [plain, configured]) execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'core.sshCommand', 'ssh -i ~/.ssh/work'], { cwd: configured });
});
afterAll(() => {
  for (const dir of [plain, configured]) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllEnvs());

describe('remoteEnv', () => {
  it("turns git's and ssh's prompts off", async () => {
    vi.stubEnv('GIT_SSH_COMMAND', '');
    vi.stubEnv('GIT_SSH', '');
    const env = await remoteEnv(plain);
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
    expect(env.GIT_SSH_COMMAND).toBe('ssh -o BatchMode=yes');
  });

  it('adds to the ssh command the person set, in the env or in core.sshCommand', async () => {
    vi.stubEnv('GIT_SSH', '');
    vi.stubEnv('GIT_SSH_COMMAND', 'ssh -o BatchMode=no -p 2222');
    expect((await remoteEnv(plain)).GIT_SSH_COMMAND).toBe(
      'ssh -o BatchMode=no -p 2222 -o BatchMode=yes',
    );
    vi.stubEnv('GIT_SSH_COMMAND', '');
    expect((await remoteEnv(configured)).GIT_SSH_COMMAND).toBe(
      'ssh -i ~/.ssh/work -o BatchMode=yes',
    );
  });

  it('leaves a GIT_SSH program alone: it has no command line to add to', async () => {
    vi.stubEnv('GIT_SSH_COMMAND', '');
    vi.stubEnv('GIT_SSH', '/usr/local/bin/my-ssh');
    const env = await remoteEnv(plain);
    expect(env.GIT_SSH_COMMAND).toBe('');
    expect(env.GIT_TERMINAL_PROMPT).toBe('0');
  });
});

describe('envForGit', () => {
  it('is for the runs that may reach a remote only', async () => {
    expect(await envForGit(plain, ['fetch', 'origin'])).toMatchObject({ GIT_TERMINAL_PROMPT: '0' });
    expect(await envForGit(plain, ['push'])).toMatchObject({ GIT_TERMINAL_PROMPT: '0' });
    expect(await envForGit(plain, ['ls-remote', '--get-url', 'origin'])).toBeUndefined();
    expect(await envForGit(plain, ['status'])).toBeUndefined();
  });
});

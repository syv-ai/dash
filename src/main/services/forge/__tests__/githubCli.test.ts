import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GithubService } from '../GithubService';

/** How the fake `gh` ends: an exit (code, signal), a spawn error's code, or spawn throwing. */
type End = { exit: number | null; signal?: string } | { error: string } | { throws: true };

const fake = vi.hoisted(() => ({
  calls: [] as { cmd: string; args: string[]; stdio: unknown }[],
  end: { exit: 0 } as End,
}));

vi.mock('child_process', async (actual) => ({
  ...(await actual<typeof import('child_process')>()),
  spawn: (cmd: string, args: string[], opts: { stdio?: unknown }) => {
    fake.calls.push({ cmd, args, stdio: opts.stdio });
    const end = fake.end;
    if ('throws' in end) throw new Error('spawn EMFILE');
    const child = new EventEmitter();
    queueMicrotask(() => {
      if ('error' in end) {
        child.emit('error', Object.assign(new Error(end.error), { code: end.error }));
      } else child.emit('exit', end.exit, end.signal ?? null);
    });
    return child;
  },
}));

/** Past every cached answer: the checks are kept by the clock alone. */
const expire = () => vi.setSystemTime(Date.now() + 60_000);

/** A fresh check of `host` ending as `end`. */
const statusOn = (end: End, host: string | null = null) => {
  fake.end = end;
  expire();
  return GithubService.cliStatus(host);
};

beforeAll(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  fake.calls = [];
  expire();
});

describe('GithubService.cliStatus', () => {
  it('asks gh for its stored token, not GitHub, and never reads it', async () => {
    expect(await statusOn({ exit: 0 })).toBe('signed-in');
    expect(fake.calls.at(-1)).toEqual({ cmd: 'gh', args: ['auth', 'token'], stdio: 'ignore' });
  });

  it("asks about the remote's host when there is one", async () => {
    await statusOn({ exit: 0 }, 'ghe.corp.example');
    expect(fake.calls.at(-1)?.args).toEqual(['auth', 'token', '--hostname', 'ghe.corp.example']);
  });

  it('reads gh not found as missing and a non-zero exit as signed out', async () => {
    expect(await statusOn({ error: 'ENOENT' })).toBe('missing');
    expect(await statusOn({ exit: 1 })).toBe('signed-out');
  });

  it("says nothing about the login when the check didn't finish, or couldn't start", async () => {
    expect(await statusOn({ exit: null, signal: 'SIGTERM' })).toBe('unknown');
    expect(await statusOn({ error: 'EACCES' })).toBe('unknown');
    expect(await statusOn({ throws: true })).toBe('unknown');
  });

  it('checks once per host while its answer is fresh', async () => {
    fake.end = { exit: 1 };
    const [a, b] = await Promise.all([GithubService.cliStatus(), GithubService.cliStatus()]);
    expect(await GithubService.cliStatus()).toBe('signed-out');
    expect([a, b]).toEqual(['signed-out', 'signed-out']);
    await GithubService.cliStatus('ghe.corp.example');
    expect(fake.calls).toHaveLength(2);
  });

  it('checks again once its answer is older than the PR poll', async () => {
    fake.end = { exit: 1 };
    await GithubService.cliStatus();
    vi.setSystemTime(Date.now() + 29_000);
    await GithubService.cliStatus();
    expect(fake.calls).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2_000);
    await GithubService.cliStatus();
    expect(fake.calls).toHaveLength(2);
  });
});

describe('GithubService.checkAvailableAfresh', () => {
  it("answers afresh, the TTL notwithstanding, and every host's check with it", async () => {
    fake.end = { exit: 1 };
    expect(await GithubService.cliStatus()).toBe('signed-out');
    expect(await GithubService.cliStatus('ghe.corp.example')).toBe('signed-out');
    // Signed in in a terminal, a moment later.
    fake.end = { exit: 0 };
    expect(await GithubService.checkAvailableAfresh()).toBe(true);
    expect(await GithubService.cliStatus('ghe.corp.example')).toBe('signed-in');
    expect(fake.calls).toHaveLength(4);
  });
});

import { describe, it, expect } from 'vitest';
import { RemoteError, remoteFailure } from '../remoteFailure';

/** A failed git run as execFile rejects it. */
const failed = (stderr: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`Command failed: git fetch origin\n${stderr}`), { stderr, ...extra });

const BOILERPLATE =
  'fatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n';

describe('remoteFailure', () => {
  it("names Azure DevOps' expired SSH key, where to add a new one, and git's link", () => {
    const stderr =
      'remote: Authentication failed: your SSH key has expired. To restore access, visit https://aka.ms/ado-ssh-public-key-expired to create a new SSH key.\n' +
      BOILERPLATE;
    expect(remoteFailure(failed(stderr))).toEqual({
      kind: 'ssh-key-expired',
      message:
        'Your Azure DevOps SSH key has expired. Add a new one in Azure DevOps → User settings → SSH public keys: https://aka.ms/ado-ssh-public-key-expired',
    });
  });

  it('says SSH sign-in failed, with the check for the host git names', () => {
    expect(
      remoteFailure(failed(`git@github.com: Permission denied (publickey).\r\n${BOILERPLATE}`)),
    ).toEqual({
      kind: 'ssh-denied',
      message:
        "Git couldn't sign in to github.com over SSH. Check that your SSH key is added there and loaded (ssh -T git@github.com).",
    });
  });

  it("takes the host from the remote when Azure DevOps' refusal names none", () => {
    expect(
      remoteFailure(
        failed(`remote: Public key authentication failed.\n${BOILERPLATE}`),
        'git@ssh.dev.azure.com:v3/org/proj/repo',
      ),
    ).toMatchObject({
      kind: 'ssh-denied',
      message: expect.stringContaining('ssh -T git@ssh.dev.azure.com'),
    });
    expect(
      remoteFailure(failed(`remote: Public key authentication failed.\n${BOILERPLATE}`))?.message,
    ).toBe(
      "Git couldn't sign in to the remote over SSH. Check that your SSH key is added there and loaded.",
    );
  });

  it.each([
    "remote: Invalid username or password.\nfatal: Authentication failed for 'https://github.com/o/r.git/'",
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "fatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 403",
  ])('says HTTPS sign-in failed: %s', (stderr) => {
    expect(remoteFailure(failed(stderr))).toEqual({
      kind: 'https-auth',
      message: "Git couldn't sign in to github.com. Sign in with your Git credential manager.",
    });
  });

  it("names the remote's host, not a docs link git's remote prints first", () => {
    expect(
      remoteFailure(
        failed(
          "remote: Support for password authentication was removed. See https://docs.github.com/get-started for more.\nfatal: Authentication failed for 'https://github.com/o/r.git/'",
        ),
      )?.message,
    ).toBe("Git couldn't sign in to github.com. Sign in with your Git credential manager.");
  });

  it('never repeats credentials from a URL', () => {
    const failure = remoteFailure(
      failed("fatal: Authentication failed for 'https://me:s3cr3t@dev.azure.com/org/p/_git/r/'"),
    );
    expect(failure).toEqual({
      kind: 'https-auth',
      message: "Git couldn't sign in to dev.azure.com. Sign in with your Git credential manager.",
    });
    const other = remoteFailure(
      failed("fatal: unexpected thing at 'https://me:s3cr3t@dev.azure.com/org/p/_git/r/'"),
    );
    expect(other?.message).toBe("unexpected thing at 'https://***@dev.azure.com/org/p/_git/r/'");
  });

  it.each([
    `ERROR: Repository not found.\n${BOILERPLATE}`,
    "remote: TF401019: The Git repository with name or identifier r does not exist or you do not have permissions for the operation you are attempting.\nfatal: repository 'https://dev.azure.com/org/p/_git/r/' not found",
  ])('says the repository is missing or out of reach: %s', (stderr) => {
    expect(remoteFailure(failed(stderr))?.kind).toBe('not-found');
  });

  it.each([
    [
      'ssh: Could not resolve hostname github.com: nodename nor servname provided, or not known\n' +
        BOILERPLATE,
      'github.com',
    ],
    [
      "fatal: unable to access 'https://dev.azure.com/org/p/_git/r/': Could not resolve host: dev.azure.com",
      'dev.azure.com',
    ],
    [
      `ssh: connect to host ssh.dev.azure.com port 22: Operation timed out\n${BOILERPLATE}`,
      'ssh.dev.azure.com',
    ],
  ])('says the network failed: %s', (stderr, host) => {
    expect(remoteFailure(failed(stderr))).toEqual({
      kind: 'network',
      message: `Git couldn't reach ${host}. Check your network connection.`,
    });
  });

  it('reads a killed git as a network failure', () => {
    expect(remoteFailure(failed('', { killed: true }))?.kind).toBe('network');
  });

  it("passes any other failure through as git's own line", () => {
    expect(remoteFailure(failed(`fatal: couldn't find remote ref refs/heads/gone\n`))).toEqual({
      kind: 'other',
      message: "couldn't find remote ref refs/heads/gone",
    });
    expect(
      remoteFailure(
        failed(
          " ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'https://github.com/o/r.git'\nhint: Updates were rejected because the remote contains work that you do not have locally.",
        ),
      ),
    ).toEqual({ kind: 'other', message: '! [rejected] main -> main (fetch first)' });
    expect(remoteFailure(null)).toBeNull();
  });

  it('keeps what a RemoteError already found', () => {
    const wrapped = new RemoteError(
      'Could not push',
      failed('git@github.com: Permission denied (publickey).'),
    );
    expect(wrapped.message).toMatch(
      /^Could not push: Git couldn't sign in to github\.com over SSH/,
    );
    expect(remoteFailure(wrapped)).toBe(wrapped.failure);
  });
});

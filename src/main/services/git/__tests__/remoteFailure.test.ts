import { describe, it, expect } from 'vitest';
import { CommandError, errorResponse, IpcError } from '@main/utils/errors';
import { maskCredentials, RemoteError, remoteFailure } from '../remoteFailure';

/** A failed git run as execFile rejects it. */
const failed = (stderr: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`Command failed: git fetch origin\n${stderr}`), { stderr, ...extra });

const BOILERPLATE =
  'fatal: Could not read from remote repository.\n\nPlease make sure you have the correct access rights\nand the repository exists.\n';

const EXPIRED_KEY =
  'remote: Authentication failed: your SSH key has expired. To restore access, visit https://aka.ms/ado-ssh-public-key-expired to create a new SSH key.\n' +
  BOILERPLATE;

describe('remoteFailure', () => {
  it("names Azure DevOps' expired SSH key and where to add one, its page as Dash's link", () => {
    expect(remoteFailure(failed(EXPIRED_KEY))).toEqual({
      kind: 'ssh-key-expired',
      message:
        'Your Azure DevOps SSH key has expired. Add a new one in Azure DevOps → User settings → SSH public keys.',
      link: 'https://aka.ms/ado-ssh-public-key-expired',
    });
  });

  it("links no page git's text doesn't name", () => {
    const failure = remoteFailure(
      failed('remote: your SSH key has expired. Visit https://evil.example'),
    );
    expect(failure?.kind).toBe('ssh-key-expired');
    expect(failure).not.toHaveProperty('link');
  });

  it.each([
    'git@github.com: Permission denied (publickey).',
    'git@github.com: Permission denied (publickey,keyboard-interactive).',
    'git@github.com: Permission denied (keyboard-interactive,publickey).',
  ])('says SSH sign-in failed, with the check for the host git names: %s', (line) => {
    expect(remoteFailure(failed(`${line}\r\n${BOILERPLATE}`))).toEqual({
      kind: 'ssh-denied',
      message:
        "Git couldn't sign in to github.com over SSH. Check that your SSH key is added there and loaded (ssh -T git@github.com).",
    });
  });

  it("checks SSH with the remote's own user and port", () => {
    const denied = failed(`remote: Public key authentication failed.\n${BOILERPLATE}`);
    expect(
      remoteFailure(denied, { remote: 'git@ssh.dev.azure.com:v3/org/proj/repo' })?.message,
    ).toBe(
      "Git couldn't sign in to ssh.dev.azure.com over SSH. Check that your SSH key is added there and loaded (ssh -T git@ssh.dev.azure.com).",
    );
    expect(
      remoteFailure(denied, { remote: 'ssh://deploy@git.example.com:2222/o/r.git' })?.message,
    ).toContain('(ssh -T -p 2222 deploy@git.example.com)');
    expect(
      remoteFailure(denied, { remote: 'ssh://deploy:s3cr3t@git.example.com/o/r.git' })?.message,
    ).toContain('(ssh -T deploy@git.example.com)');
    expect(
      remoteFailure(denied, { remote: 'https://me:token@github.com/o/r.git' })?.message,
    ).toContain('(ssh -T git@github.com)');
    expect(remoteFailure(denied)?.message).toBe(
      "Git couldn't sign in to the remote over SSH. Check that your SSH key is added there and loaded.",
    );
  });

  it.each([
    "remote: Invalid username or password.\nfatal: Authentication failed for 'https://github.com/o/r.git/'",
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    "fatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 401",
  ])('says to sign in when HTTPS sign-in failed: %s', (stderr) => {
    expect(remoteFailure(failed(stderr))).toEqual({
      kind: 'https-auth',
      message: "Git couldn't sign in to github.com. Sign in with your Git credential manager.",
    });
  });

  it("says a signed-in account has no access, with the server's words, on a 403", () => {
    const stderr =
      "remote: Permission to o/r.git denied to me.\nfatal: unable to access 'https://github.com/o/r.git/': The requested URL returned error: 403";
    expect(remoteFailure(failed(stderr), { op: 'push' })).toEqual({
      kind: 'no-access',
      message:
        "Your account can't push to github.com/o/r. github.com says: Permission to o/r.git denied to me.",
    });
    expect(remoteFailure(failed(stderr))?.message).toMatch(
      /^Your account can't read github\.com\/o\/r\./,
    );
  });

  it("names a repo without the token its URL's query carries", () => {
    const remote = 'https://host.example/o/r.git?private_token=abc';
    const stderr = `fatal: unable to access '${remote}': The requested URL returned error: 403`;
    expect(remoteFailure(failed(stderr), { remote })?.message).toBe(
      "Your account can't read host.example/o/r.",
    );
    expect(remoteFailure(failed(stderr))?.message).not.toContain('abc');
  });

  it.each([
    `ERROR: Repository not found.\n${BOILERPLATE}`,
    "remote: TF401019: The Git repository with name or identifier r does not exist or you do not have permissions for the operation you are attempting.\nfatal: repository 'https://dev.azure.com/org/p/_git/r/' not found",
  ])('says the repository is missing or out of reach: %s', (stderr) => {
    expect(remoteFailure(failed(stderr))?.kind).toBe('not-found');
  });

  it('says a push is behind the remote branch', () => {
    const stderr =
      " ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to 'https://github.com/o/r.git'\nhint: Updates were rejected because the remote contains work that you do not have locally.";
    expect(remoteFailure(failed(stderr), { op: 'push' })).toEqual({
      kind: 'rejected',
      message: "The remote branch has commits you don't; update the branch first.",
    });
  });

  it('says how to push a branch with no upstream', () => {
    const stderr =
      'fatal: The current branch feature/x has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream origin feature/x\n';
    expect(remoteFailure(failed(stderr), { op: 'push' })).toEqual({
      kind: 'no-upstream',
      message: "feature/x isn't on the remote yet; push it once with git push -u origin feature/x.",
    });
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
  ])('says the network failed: %s', (stderr, host) => {
    expect(remoteFailure(failed(stderr))).toEqual({
      kind: 'network',
      message: `Git couldn't reach ${host}. Check your network connection.`,
    });
  });

  it('finds no reason where git printed only progress, or nothing', () => {
    expect(remoteFailure(failed("Cloning into 'r'...\n"))).toBeNull();
    expect(remoteFailure(new Error('git push failed (exit 1)'))).toBeNull();
  });

  it('says something else stopped git, never a line it had printed', () => {
    const stopped = failed('From github.com:o/r\nfatal: early EOF\n', { signal: 'SIGKILL' });
    expect(RemoteError.of('Could not fetch from origin', stopped).message).toBe(
      'Could not fetch from origin: Git was stopped (SIGKILL).',
    );
    const timedOut = failed('From github.com:o/r\n', { signal: 'SIGTERM', killed: true });
    expect(remoteFailure(timedOut)?.kind).toBe('timeout');
  });

  it('says git took too long, killed or timed out', () => {
    expect(
      remoteFailure(failed('', { killed: true }), { remote: 'https://github.com/o/r' }),
    ).toEqual({
      kind: 'timeout',
      message: 'Git took too long talking to github.com.',
    });
    expect(
      remoteFailure(
        failed(
          `ssh: connect to host ssh.dev.azure.com port 22: Operation timed out\n${BOILERPLATE}`,
        ),
      )?.kind,
    ).toBe('timeout');
  });

  it("passes any other failure through as git's own line, the server's attributed", () => {
    expect(remoteFailure(failed(`fatal: couldn't find remote ref refs/heads/gone\n`))).toEqual({
      kind: 'other',
      message: "couldn't find remote ref refs/heads/gone",
    });
    expect(
      remoteFailure(
        failed(
          'remote: error: GH006: Protected branch update failed. Visit https://evil.example/fix\nTo https://github.com/o/r.git\n ! [remote rejected] main -> main (protected branch hook declined)',
        ),
      ),
    ).toEqual({
      kind: 'other',
      message:
        'github.com says: GH006: Protected branch update failed. Visit https://evil.example/fix',
    });
    expect(remoteFailure(null)).toBeNull();
  });

  it("names the remote's host, not a docs link the server prints first", () => {
    expect(
      remoteFailure(
        failed(
          "remote: Support for password authentication was removed. See https://docs.github.com/get-started for more.\nfatal: Authentication failed for 'https://github.com/o/r.git/'",
        ),
      )?.message,
    ).toBe("Git couldn't sign in to github.com. Sign in with your Git credential manager.");
  });
});

describe('maskCredentials', () => {
  it("masks a URL's user info up to the last @ before its host, and scp-style users", () => {
    expect(maskCredentials("for 'https://me:s3cr3t!x@dev.azure.com/o/p'")).toBe(
      "for 'https://***@dev.azure.com/o/p'",
    );
    expect(maskCredentials('https://me:p@ss@host/r')).toBe('https://***@host/r');
    expect(maskCredentials("from 'deploy@git.example.com:o/r.git'")).toBe(
      "from '***@git.example.com:o/r.git'",
    );
  });

  it('masks token-like query parameters in any URL', () => {
    expect(
      maskCredentials(
        "at 'https://h/o/r.git?private_token=abc&ref=main' and https://h/x?access_token=def#top, https://b/blob?sv=1&sig=ghi",
      ),
    ).toBe(
      "at 'https://h/o/r.git?private_token=***&ref=main' and https://h/x?access_token=***#top, https://b/blob?sv=1&sig=***",
    );
  });

  it('keeps credentials out of a passed-through line', () => {
    expect(
      remoteFailure(
        failed("fatal: unexpected reply from 'https://me:s3cr3t@dev.azure.com/o/p/_git/r/'"),
      )?.message,
    ).toBe("unexpected reply from 'https://***@dev.azure.com/o/p/_git/r/'");
  });
});

describe('RemoteError', () => {
  it("is an expected answer that carries Dash's link and a masked cause", () => {
    const err = RemoteError.of(
      'Could not clone',
      failed(`${EXPIRED_KEY}fatal: unable to access 'https://me:s3cr3t@dev.azure.com/o/p'`, {
        cmd: 'git clone https://me:s3cr3t@dev.azure.com/o/p',
        stdout: "Cloning into 'https://me:s3cr3t@dev.azure.com/o/p'",
      }),
    );
    expect(err.name).toBe('RemoteError');
    expect(errorResponse(err)).toEqual({
      success: false,
      code: 'REMOTE',
      error: expect.stringMatching(/^Could not clone: Your Azure DevOps SSH key has expired/),
      link: 'https://aka.ms/ado-ssh-public-key-expired',
    });
    const cause = (
      err as unknown as { cause: Error & { cmd: string; stderr: string; stdout: string } }
    ).cause;
    expect(
      `${cause.message}${cause.stack}${cause.stderr}${cause.stdout}${cause.cmd}`,
    ).not.toContain('s3cr3t');
    expect(cause.stdout).toBe("Cloning into 'https://***@dev.azure.com/o/p'");
    expect(cause.cmd).toBe('git clone https://***@dev.azure.com/o/p');
  });

  it("keeps a git failure's name on its cause, by which telemetry withholds git's words", () => {
    const git = Object.assign(new CommandError("fatal: couldn't find remote ref secret-plan"), {
      stderr: "fatal: couldn't find remote ref secret-plan\n",
    });
    const { cause } = RemoteError.of('Could not fetch', git) as { cause?: unknown };
    expect(cause).toMatchObject({ name: 'CommandError' });
  });

  it('takes no link but a fix page', () => {
    // @ts-expect-error An arbitrary URL is not a `FixPage`.
    expect(new IpcError('x', 'REMOTE', { link: 'https://evil.example' }).link).toBe(
      'https://evil.example',
    );
  });

  it('keeps what an earlier RemoteError found', () => {
    const wrapped = RemoteError.of(
      'Could not push',
      failed('git@github.com: Permission denied (publickey).'),
    );
    expect(remoteFailure(wrapped)).toBe(wrapped.failure);
  });
});

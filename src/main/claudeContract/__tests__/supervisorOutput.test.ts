import { describe, it, expect } from 'vitest';
import {
  parseDispatchOutput,
  isDispatchFailure,
  parseUntrustedRoot,
  parseUntrustedAddDir,
} from '../supervisorOutput';

describe('parseDispatchOutput', () => {
  it('extracts the short job id from the backgrounded line', () => {
    const out =
      'backgrounded · 5ebbd6cc · my task\n\n  claude attach 5ebbd6cc\n  claude logs 5ebbd6cc\n';
    expect(parseDispatchOutput(out)).toBe('5ebbd6cc');
  });

  it('ignores ANSI colour codes and leading noise', () => {
    expect(parseDispatchOutput('warning: x\n\x1b[2mbackgrounded\x1b[0m · deadbeef · t')).toBe(
      'deadbeef',
    );
  });

  it('reads the job id of a woken session and of a copy', () => {
    const woke =
      'note: woke session 7ec72810 with its saved options (--mcp-config, --name).\nbackgrounded · 7ec72810 · t\n';
    expect(parseDispatchOutput(woke)).toBe('7ec72810');
    const copy =
      'note: session 7ec72810 is already running in the background, so this started a copy as 73a3165a.\nbackgrounded · 73a3165a\n';
    expect(parseDispatchOutput(copy)).toBe('73a3165a');
  });

  it('returns null when the line is missing', () => {
    expect(parseDispatchOutput("Couldn't start a background session")).toBeNull();
    expect(isDispatchFailure("Couldn't start a background session: no such dir")).toBe(true);
    expect(isDispatchFailure('backgrounded · 5ebbd6cc · t')).toBe(false);
  });
});

describe('parseUntrustedRoot', () => {
  it('reads the folder Claude Code wants trusted from the --bg refusal', () => {
    expect(
      parseUntrustedRoot(
        'Workspace not trusted. Run `claude` in /Users/me/repos/dffd once and accept the trust prompt, then retry.\n',
      ),
    ).toBe('/Users/me/repos/dffd');
  });

  it('keeps spaces in the path and ignores colour codes', () => {
    expect(
      parseUntrustedRoot(
        '\x1b[31mWorkspace not trusted. Run `claude` in /Users/me/My Repos/app once and accept\x1b[0m',
      ),
    ).toBe('/Users/me/My Repos/app');
  });

  it('is null for any other failure', () => {
    expect(parseUntrustedRoot("couldn't start a background session")).toBeNull();
  });
});

describe('parseUntrustedAddDir', () => {
  const LIVE =
    'Added folder not trusted: /Users/me/jobs/agent-flags/untrusted-dir. Leave out its --add-dir or, if you trust it and everything in its repository or below it, start `claude` there once and accept the trust prompt.';

  it('reads the added folder Claude Code wants trusted (2.1.332, live)', () => {
    expect(parseUntrustedAddDir(LIVE)).toBe('/Users/me/jobs/agent-flags/untrusted-dir');
    expect(
      parseUntrustedAddDir(`\x1b[31m${LIVE.replace('/Users/me', '/Users/my name')}\x1b[0m`),
    ).toBe('/Users/my name/jobs/agent-flags/untrusted-dir');
  });

  it('is null for the workspace refusal and anything else', () => {
    expect(
      parseUntrustedAddDir(
        'Workspace not trusted. Run `claude` in /p once and accept the trust prompt, then retry.',
      ),
    ).toBeNull();
    expect(parseUntrustedAddDir('backgrounded · 12345678 · t')).toBeNull();
  });
});

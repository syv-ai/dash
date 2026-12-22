import { describe, expect, it } from 'vitest';
import { claudeProcessKind, claudeSubcommand } from '../processCommands';
import { expectLinear } from '@main/utils/__tests__/helpers/linearTime';

const VERSIONS = '/Users/me/.local/share/claude/versions';

describe('claudeProcessKind', () => {
  it.each([
    [
      '/Users/me/.local/bin/claude daemon run --first-version=2.1.353 --json-path /Users/me/.claude/daemon.json',
      'supervisor',
    ],
    ['node /usr/lib/node_modules/@anthropic-ai/claude-code/cli.js daemon run', 'supervisor'],
    [`${VERSIONS}/2.1.355 daemon run`, 'supervisor'],
    [
      `claude bg-pty-host --bg-pty-host /tmp/cc-daemon-501/9/spare/6.pty.sock 200 50 -- ${VERSIONS}/2.1.353 --bg-spare /tmp/x`,
      'pty-host',
    ],
    [`${VERSIONS}/2.1.353 --bg-pty-host /tmp/6.pty.sock 200 50`, 'pty-host'],
    ['claude bg-spare --bg-spare /tmp/cc-daemon-501/920ed229/spare/12.claim.sock', 'session'],
    [
      `${VERSIONS}/bundles/2.1@b8/claude.app/Contents/MacOS/claude --bg-spare /tmp/12.claim.sock`,
      'session',
    ],
    ['/Users/me/.local/bin/claude attach dcbf4608', 'client'],
    ['claude', 'other'],
    ['claude -p fix it', 'other'],
    ['/Users/Jo Smith/.local/bin/claude --resume x', 'other'],
    ['claude agents --json --all', 'other'],
  ])('%s is %s', (command, kind) => {
    expect(claudeProcessKind(command)).toBe(kind);
  });

  it.each([
    undefined,
    '',
    'vim claude',
    '/usr/bin/vim /Users/me/claude daemon',
    '/bin/zsh -c /Users/me/.local/bin/claude daemon run',
    'claudette daemon',
    '/Users/me/claude/build.sh daemon',
    'node server.js daemon',
  ])('%s is not Claude Code', (command) => {
    expect(claudeProcessKind(command)).toBeNull();
  });

  it('reads a long command line in linear time', () => {
    expectLinear((n) => `/${'a/ b'.repeat(n)}`, claudeProcessKind);
    expectLinear((n) => `claude${' '.repeat(n)}`, claudeProcessKind);
  });
});

it('claudeSubcommand gives the first argument, and tells none from a program that is not Claude Code', () => {
  expect(claudeSubcommand('claude bg-relay --x')).toBe('bg-relay');
  expect(claudeSubcommand('claude')).toBe('');
  expect(claudeSubcommand('zsh bg-relay')).toBeNull();
});

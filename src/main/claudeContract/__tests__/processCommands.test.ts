import { describe, expect, it } from 'vitest';
import { claudeProcessKind } from '../processCommands';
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
    ['/Users/me/.local/bin/claude attach dcbf4608', 'other'],
    ['claude', 'other'],
    ['claude -p fix it', 'other'],
    ['/Users/Jo Smith/.local/bin/claude --resume x', 'other'],
    ['claude agents --json --all', 'other'],
    [
      String.raw`C:\npm\prefix\node_modules\@anthropic-ai\claude-code\bin\claude.exe daemon run --origin transient`,
      'supervisor',
    ],
    [
      String.raw`"C:\Users\Jo Smith\.local\bin\claude.exe" daemon run --origin transient`,
      'supervisor',
    ],
    [
      String.raw`C:\Users\Jo Smith\.local\bin\claude.exe --bg-pty-host \\.\pipe\cc-daemon-9-pty-0a4488b4 200 50 -- C:\x\claude.exe --session-id 0a`,
      'pty-host',
    ],
    [String.raw`C:\Users\me\.local\bin\claude.exe --session-id 0a4488b4 --name p`, 'other'],
    [String.raw`"C:\npm\prefix\\node_modules\x\claude.exe"    attach 0a4488b4`, 'other'],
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
    String.raw`C:\\Windows\\system32\\cmd.exe /c C:\\npm\\claude.exe daemon run`,
    String.raw`"C:\\Program Files\\vim.exe" C:\\me\\claude.exe daemon`,
    String.raw`C:\\bin\\vim.exe C:\\me\\claude.exe daemon`,
    'rg --ant-search-server',
  ])('%s is not Claude Code', (command) => {
    expect(claudeProcessKind(command)).toBeNull();
  });

  it('reads a long command line in linear time', () => {
    expectLinear((n) => `/${'a/ b'.repeat(n)}`, claudeProcessKind);
    expectLinear((n) => `claude${' '.repeat(n)}`, claudeProcessKind);
    expectLinear((n) => `C:\\${'a b\\'.repeat(n)}`, claudeProcessKind);
  });
});

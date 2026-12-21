import { describe, expect, it } from 'vitest';
import { scrubText } from '../telemetryScrub';
import { expectLinear } from '@main/utils/__tests__/helpers/linearTime';

const home = '/Users/alice';

describe('scrubText', () => {
  it('replaces user paths, keeping the app bundle’s own frames readable', () => {
    const stack = [
      "Error: ENOENT: no such file or directory, open '/Users/alice/repos/secret-plan/notes.md'",
      '    at readFile (/Applications/Dash.app/Contents/Resources/app.asar/dist/main/main/services/GitService.js:12:3)',
      '    at /Users/alice/repos/dash/dist/main/main/ipc/gitIpc.js:40:9',
    ].join('\n');
    expect(scrubText(stack, { home })).toBe(
      [
        "Error: ENOENT: no such file or directory, open '<path>'",
        '    at readFile (app:/dist/main/main/services/GitService.js:12:3)',
        '    at <path>',
      ].join('\n'),
    );
  });

  it('replaces home-relative, Windows and file:// paths', () => {
    expect(scrubText('cd ~/work/acme failed', { home })).toBe('cd <path> failed');
    expect(scrubText('C:\\Users\\alice\\x.txt missing', { home: 'C:\\Users\\alice' })).toBe(
      '<path> missing',
    );
    expect(scrubText('at file:///Users/alice/a.js:1:1', { home })).toBe('at <path>');
  });

  it('redacts tokens and email addresses', () => {
    expect(
      scrubText('auth ghp_abcdefghijklmnopqrstuvwxyz0123456789 for bob@example.com', { home }),
    ).toBe('auth <redacted> for <redacted>');
    expect(scrubText('key sk-ant-api03-abcDEF_123', { home })).toBe('key <redacted>');
  });

  it('keeps only the program of a failed command, not its arguments or output', () => {
    expect(
      scrubText(
        'Command failed: gh pr list --head secret-plan --state all\nno repository acme/secret',
        { home },
      ),
    ).toBe('Command failed: gh');
    expect(
      scrubText('Command failed: C:\\Program Files\\Git\\git.exe switch secret-plan', { home }),
    ).toBe('Command failed: <command>');
  });

  it('keeps the stack under a failed command', () => {
    const stack = [
      'Error: Command failed: git switch secret-plan',
      "fatal: invalid reference: 'secret-plan'",
      '    at genericNodeError (node:internal/errors:985:15)',
      '    at ChildProcess.exithandler (node:child_process:417:12)',
    ].join('\n');
    expect(scrubText(stack, { home })).toBe(
      [
        'Error: Command failed: git',
        '    at genericNodeError (node:internal/errors:985:15)',
        '    at ChildProcess.exithandler (node:child_process:417:12)',
      ].join('\n'),
    );
  });

  it('keeps the blank line a newline-terminated stderr leaves above the stack', () => {
    const stack = [
      'Error: Command failed: git switch secret-plan',
      "fatal: invalid reference: 'secret-plan'",
      '',
      '    at genericNodeError (node:internal/errors:985:15)',
    ].join('\n');
    expect(scrubText(stack, { home })).toBe(
      [
        'Error: Command failed: git',
        '',
        '    at genericNodeError (node:internal/errors:985:15)',
      ].join('\n'),
    );
  });

  it('scrubs a failed command with a long run of blank lines in linear time', () => {
    expectLinear(
      (n) => `Command failed: git x${'\n'.repeat(n)}y`,
      (text) => scrubText(text, { home }),
    );
  });

  it('scrubs one long token, and a long run of address-like text, in linear time', () => {
    expectLinear(
      (n) => 'a'.repeat(n),
      (text) => scrubText(text, { home }),
    );
    expectLinear(
      (n) => 'a@a'.repeat(n / 3),
      (text) => scrubText(text, { home }),
    );
  });

  it('replaces the branch and task names Dash quotes in its own errors', () => {
    expect(scrubText("Branch 'secret-plan' already exists", { home })).toBe(
      "Branch '<name>' already exists",
    );
    expect(scrubText("Invalid branch name: 'it's secret'", { home })).toBe(
      "Invalid branch name: '<name>'",
    );
    expect(scrubText('Task "Secret plan" was created, but', { home })).toBe(
      'Task "<name>" was created, but',
    );
  });

  it('leaves plain words and relative module names alone', () => {
    expect(scrubText('TypeError: Cannot read properties of undefined (reading x)', { home })).toBe(
      'TypeError: Cannot read properties of undefined (reading x)',
    );
  });
});

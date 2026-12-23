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
    expect(scrubText('cd ~/work/acme failed', { home })).toBe('cd <path>');
    expect(scrubText('C:\\Users\\alice\\x.txt missing', { home: 'C:\\Users\\alice' })).toBe(
      '<path>',
    );
    expect(scrubText('at file:///Users/alice/a.js:1:1', { home })).toBe('at <path>');
  });

  it.each([
    ["open '/Users/alice/My Project/a plan.md' failed", "open '<path>' failed"],
    ["open '/Users/alice/Bob's (old) plan/x' failed", "open '<path>' failed"],
    ['at load (/Volumes/Work Disk/acme (old)/x.js:4:2)', 'at load (<path>)'],
    ['    at /Volumes/Work Disk/acme/x.js:4:2', '    at <path>'],
    ['cwd:/Users/alice/My Project/src is gone', 'cwd:<path>'],
    ['/srv/My Project/the plan.md is missing', '<path>'],
    ['/srv/My Project/the plan: not a repository', '<path>: not a repository'],
    ['cannot copy /srv/My Project/a.md to /srv/Other Project', 'cannot copy <path>'],
    ["open '/srv/Bob's secret plan", "open '<path>"],
    ['C:\\Users\\Alice Smith\\My Project\\x.txt missing', '<path>'],
    ['at file:///srv/My Project/a.js:1:1', 'at <path>'],
    ['cwd /Users/alice/acme.io redesign does not exist', 'cwd <path>'],
    ['cwd /srv/a/Acme Inc.dk Secret Client', 'cwd <path>'],
    ["cwd /srv/a/acme.io's redesign", 'cwd <path>'],
    ['/srv/My Project/a.js:4:2 threw', '<path> threw'],
    ['read /srv/My Project/a.md, then stopped', 'read <path>, then stopped'],
    ["open '/Acme Corp/notes/plan.md' failed", "open '<path>' failed"],
    ['at load (/Acme Corp/notes/x.js:4:2)', 'at load (<path>)'],
    ['spawn /opt/homebrew/bin/gh ENOENT', 'spawn <path> ENOENT'],
    ['open C:/Users/bob/My Project/x.txt', 'open <path>'],
    ['open \\\\server\\share\\My Project\\x.txt', 'open <path>'],
    ['at file://server/share/My Project/a.js:1:1', 'at <path>'],
  ])('removes the whole of a path with spaces: %s', (text, scrubbed) => {
    expect(scrubText(text, { home })).toBe(scrubbed);
  });

  it('keeps the module path of a bundle installed in a folder with a space', () => {
    expect(
      scrubText(
        'at f (/Users/alice/My Apps/Dash.app/Contents/Resources/app.asar/dist/main.js:1:2)',
        { home },
      ),
    ).toBe('at f (app:/dist/main.js:1:2)');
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

  it('scrubs a line of many paths, or of many quotes, in linear time', () => {
    for (const part of [
      '/a/b ',
      "'/a/b' ",
      '(/a/b ',
      '/a/b app:/x ',
      "'a",
      '.a',
      '.a:1',
      '~/',
      "'/a ",
      '\\\\\\\\a',
      ' EABC',
    ]) {
      expectLinear(
        (n) => `'/a/b${part.repeat(n / part.length)}`,
        (text) => scrubText(text, { home }),
      );
    }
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

  it('leaves a web address alone', () => {
    const text = 'GET https://example.com/a/b failed';
    expect(scrubText(text, { home })).toBe(text);
  });

  it('leaves plain words and relative module names alone', () => {
    expect(scrubText('TypeError: Cannot read properties of undefined (reading x)', { home })).toBe(
      'TypeError: Cannot read properties of undefined (reading x)',
    );
  });
});

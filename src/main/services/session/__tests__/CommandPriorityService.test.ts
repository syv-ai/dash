import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

vi.mock('electron', () => ({ app: {} }));

import { CommandPriorityService } from '../CommandPriorityService';

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
const runOn = (name: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { ...platform, value: name });

let dir: string;
let file: string;
let service: CommandPriorityService;

beforeEach(() => {
  runOn('darwin');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dash's priority-"));
  file = path.join(dir, 'session-env', 'command-priority.sh');
  service = new CommandPriorityService(() => file);
});
afterEach(() => {
  Object.defineProperty(process, 'platform', platform);
  fs.rmSync(dir, { recursive: true, force: true });
});

const written = () => fs.readFileSync(file, 'utf8');

describe('CommandPriorityService', () => {
  it('writes the low clamp at its first start', () => {
    service.start();
    expect(written()).toContain('taskpolicy -c utility');
  });

  it("keeps the last run's choice at start, until the setting arrives", () => {
    service.set('normal');
    const next = new CommandPriorityService(() => file);
    next.start();
    expect(written()).not.toContain('taskpolicy');
    next.set('low');
    expect(written()).toContain('taskpolicy');
  });

  it('does not write the same level twice', () => {
    service.set('low');
    fs.rmSync(file);
    service.set('low');
    expect(fs.existsSync(file)).toBe(false);
  });

  it.each(['linux', 'win32'] as const)('does nothing on %s', (name) => {
    runOn(name);
    service.start();
    service.set('low');
    expect(fs.existsSync(file)).toBe(false);
    expect(service.sessionStart()).toEqual([]);
  });
});

describe.runIf(platform.value === 'darwin').each([
  ['zsh', '/bin/zsh', '$ZSH_EXECUTION_STRING'],
  ['bash', '/bin/bash', '$BASH_EXECUTION_STRING'],
])('a command in a %s session with the hook', (_name, shell, ownText) => {
  /** The command line Claude Code builds: what the hooks left in its env file, then the command. */
  const lineOf = (command: string) => {
    const envFile = path.join(dir, 'env.sh');
    for (const hook of service.sessionStart()) {
      execFileSync('sh', ['-c', hook.command], {
        env: { ...process.env, CLAUDE_ENV_FILE: envFile },
      });
    }
    return `${fs.readFileSync(envFile, 'utf8')}${command}`;
  };
  const run = (command: string) => {
    const { stdout, stderr, status } = spawnSync(shell, ['-c', lineOf(command)], {
      cwd: dir,
      encoding: 'utf8',
      // The suite may itself run in a clamped task.
      env: { ...process.env, DASH_CLAMPED: '' },
      input: 'from stdin\n',
      timeout: 10_000,
    });
    return { stdout, stderr, status };
  };
  const PRIORITY = 'ps -o pri= -p $$';
  const priorityOf = (command: string) => Number(run(command).stdout);
  /** What a child of this test runs at: already low when the suite itself is clamped. */
  const plain = () => Number(execFileSync('sh', ['-c', PRIORITY], { encoding: 'utf8' }));
  /** The scheduler's priority for the utility clamp. */
  const UTILITY = 20;

  it('runs under the clamp at Low, and so does a child it leaves running', () => {
    service.set('low');
    expect(priorityOf(PRIORITY)).toBeLessThanOrEqual(UTILITY);
    const child = 'nohup sleep 2 >/dev/null 2>&1 & ps -o pri= -p $!';
    expect(priorityOf(child)).toBeLessThanOrEqual(UTILITY);
  });

  it('follows the setting at the next command, with no new session', () => {
    service.set('low');
    expect(run('echo "[$DASH_CLAMPED]"').stdout).toBe('[1]\n');
    service.set('normal');
    expect(run('echo "[$DASH_CLAMPED]"').stdout).toBe('[]\n');
    expect(priorityOf(PRIORITY)).toBe(plain());
  });

  it('comes through whole: its text, output, errors, stdin and exit code', () => {
    service.set('low');
    const command = [
      `printf '%s|' 'sq' "dq $((1+1))" $'a\\tb\\'c\\\\'; cat <<'EOF'`,
      'line $X `no` "q"',
      '  æø ✓',
      'EOF',
      'cat; echo oops >&2',
      `printf %s "${ownText}" > own-text`,
      '(exit 7)',
    ].join('\n');
    expect(run(command)).toEqual({
      stdout: 'sq|dq 2|a\tb\'c\\|line $X `no` "q"\n  æø ✓\nfrom stdin\n',
      stderr: 'oops\n',
      status: 7,
    });
    expect(fs.readFileSync(path.join(dir, 'own-text'), 'utf8')).toBe(lineOf(command));
  });

  it('runs plainly without the file', () => {
    service.set('low');
    fs.rmSync(file);
    expect(run('echo ran; (exit 3)')).toEqual({ stdout: 'ran\n', stderr: '', status: 3 });
  });

  it('runs plainly without taskpolicy', () => {
    service.set('low');
    fs.writeFileSync(file, written().replace(/\/usr\/sbin\/taskpolicy/g, '/usr/sbin/no-such'));
    expect(run('echo "[$DASH_CLAMPED]"')).toEqual({ stdout: '[]\n', stderr: '', status: 0 });
  });
});

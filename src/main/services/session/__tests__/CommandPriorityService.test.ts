import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { shellQuote } from '@shared/shellQuote';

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

  it('survives a folder it cannot write, and writes at the next push', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fs.writeFileSync(path.dirname(file), 'in the way');
    expect(() => service.start()).not.toThrow();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
    fs.rmSync(path.dirname(file));
    service.set('low');
    expect(written()).toContain('taskpolicy');
  });

  it.each(['linux', 'win32'] as const)('does nothing on %s', (name) => {
    runOn(name);
    service.start();
    service.set('low');
    expect(fs.existsSync(file)).toBe(false);
    expect(service.sessionStart()).toEqual([]);
  });
});

/** Turns away macOS's own bash, 3.2; Claude Code (2.1.355) starts most lines with it, not all. */
const BASH_GUARD = `{ case "\${BASH_VERSINFO-}" in '2'|'3') \\builtin exit 126;; esac; } && `;

describe.runIf(platform.value === 'darwin').each([
  ['zsh', '/bin/zsh', '$ZSH_EXECUTION_STRING', '.zprofile'],
  ['bash', '/bin/bash', '$BASH_EXECUTION_STRING', '.bash_profile'],
])('a command in a %s session with the hook', (_name, shell, ownText, profile) => {
  /** The command line Claude Code builds: what the hooks left in its env file, then the command. */
  const lineOf = (command: string, before = '') => {
    const envFile = path.join(dir, 'env.sh');
    for (const hook of service.sessionStart()) {
      execFileSync('sh', ['-c', hook.command], {
        env: { ...process.env, CLAUDE_ENV_FILE: envFile },
      });
    }
    return `${before}${fs.readFileSync(envFile, 'utf8')}${command}`;
  };
  const run = (
    command: string,
    {
      bin = shell,
      flags = ['-c'],
      before,
      env,
    }: { bin?: string; flags?: string[]; before?: string; env?: Record<string, string> } = {},
  ) => {
    const { stdout, stderr, status } = spawnSync(bin, [...flags, lineOf(command, before)], {
      cwd: dir,
      encoding: 'utf8',
      // The person's own startup files stay out of it.
      env: {
        ...process.env,
        HOME: dir,
        ZDOTDIR: dir,
        BASH_ENV: undefined,
        DASH_CLAMPED: undefined,
        DASH_CLAMP_DEPTH: undefined,
        ...env,
      },
      input: 'from stdin\n',
      timeout: 10_000,
    });
    return { stdout, stderr, status };
  };
  /** What Claude Code (2.1.355) puts around the env file and the command. */
  const runAsClaudeCode = (command: string, guard = '') => {
    const snapshot = path.join(dir, 'shell-snapshots', 'snapshot.sh');
    fs.mkdirSync(path.dirname(snapshot));
    fs.writeFileSync(snapshot, 'setopt login 2>/dev/null || true\n');
    const cwdFile = path.join(dir, 'cwd');
    const result = run(
      `: && \\builtin setopt NO_EXTENDED_GLOB 2>/dev/null || true && eval ${shellQuote(command)} < /dev/null && pwd -P >| ${shellQuote(cwdFile)}`,
      {
        before: `${guard}source ${shellQuote(snapshot)} 2>/dev/null || true && `,
        env: { TASK_VAR: 'task' },
      },
    );
    return { ...result, cwd: fs.readFileSync(cwdFile, 'utf8') };
  };
  /** Whether the shell was started again: its marker is its own pid. A priority
   *  can't say so when the suite itself runs in a clamped task. */
  const CLAMPED = '[ "$DASH_CLAMPED" = "$$" ] && echo clamped || echo "plain [$DASH_CLAMPED]"';
  /** The scheduler's priority for the utility clamp. */
  const UTILITY = 20;

  it('runs under the clamp at Low, and so does a child it leaves running', () => {
    service.set('low');
    expect(run(CLAMPED).stdout).toBe('clamped\n');
    // Several reads: macOS lifts a clamped process for a moment now and then.
    const child =
      'nohup sleep 2 >/dev/null 2>&1 & for i in 1 2 3 4 5; do ps -o pri= -p $!; sleep 0.05; done';
    expect(run(child).stdout.trim().split(/\s+/).map(Number)).toContain(UTILITY);
  });

  it('follows the setting at the next command, with no new session', () => {
    service.set('low');
    expect(run(CLAMPED).stdout).toBe('clamped\n');
    service.set('normal');
    expect(run(CLAMPED).stdout).toBe('plain []\n');
  });

  it("is clamped with another shell's marker in its env", () => {
    service.set('low');
    expect(run(CLAMPED, { env: { DASH_CLAMPED: '1' } }).stdout).toBe('clamped\n');
  });

  it('is clamped again in a session started from its own command', () => {
    service.set('low');
    const nested = `${shell} -c '. ./env.sh; ${CLAMPED}; echo "$DASH_CLAMP_DEPTH"'`;
    // `true` last: zsh execs its last command, which would keep the pid.
    expect(run(`${CLAMPED}; ${nested}; true`).stdout).toBe('clamped\nclamped\n2\n');
  });

  it('still runs once, and ends, with a taskpolicy that forks', () => {
    service.set('low');
    const fake = path.join(dir, 'taskpolicy');
    // Not its last command, so the shell can't exec it: a new pid each time.
    fs.writeFileSync(
      fake,
      [
        '#!/bin/sh',
        'echo x >> launches',
        // An unbounded re-launch must fail the test, not fill the machine.
        '[ "$(wc -l < launches)" -gt 20 ] && exit 1',
        'shift 2',
        '"$@"',
        'exit $?',
      ].join('\n'),
      { mode: 0o755 },
    );
    fs.writeFileSync(file, written().replace(/\/usr\/sbin\/taskpolicy/g, shellQuote(fake)));
    expect(run('echo ran; (exit 7)')).toEqual({ stdout: 'ran\n', stderr: '', status: 7 });
    expect(fs.readFileSync(path.join(dir, 'launches'), 'utf8')).toBe('x\n'.repeat(8));
  });

  it.each([[['-c', '-l']], [['-l', '-c']], [['-lc']], [['-cl']]])(
    "keeps a login shell's profile functions, started with %j",
    (flags) => {
      service.set('low');
      fs.writeFileSync(path.join(dir, profile), 'from_profile() { echo found; }\n');
      expect(run(`from_profile; ${CLAMPED}`, { flags })).toEqual({
        stdout: 'found\nclamped\n',
        stderr: '',
        status: 0,
      });
    },
  );

  it("runs Claude Code's whole line again: the command's cd is kept, and no profile runs", () => {
    service.set('low');
    fs.writeFileSync(path.join(dir, profile), 'echo noise; export TASK_VAR=from-profile\n');
    fs.mkdirSync(path.join(dir, 'sub'));
    expect(runAsClaudeCode(`cd sub; echo "$TASK_VAR"; ${CLAMPED}`)).toEqual({
      stdout: 'task\nclamped\n',
      stderr: '',
      status: 0,
      cwd: `${fs.realpathSync(dir)}/sub\n`,
    });
  });

  // Only zsh lets the snapshot say login, and only it gets past the guard here.
  it.runIf(shell === '/bin/zsh')("runs no profile behind Claude Code's bash guard either", () => {
    service.set('low');
    fs.writeFileSync(path.join(dir, profile), 'echo noise\n');
    expect(runAsClaudeCode(CLAMPED, BASH_GUARD).stdout).toBe('clamped\n');
  });

  it('runs plainly with DYLD variables, which the clamp would lose', () => {
    service.set('low');
    // Set by the command line itself: macOS strips it on the way into /bin/zsh too.
    const before = 'export DYLD_PROBE=1 DYLD_OTHER=2\n';
    expect(run(`echo $DYLD_PROBE; ${CLAMPED}`, { before })).toEqual({
      stdout: '1\nplain []\n',
      stderr: '',
      status: 0,
    });
  });

  it('runs plainly, and unmarked, in a shell that cannot say what it runs', () => {
    service.set('low');
    expect(run(CLAMPED, { bin: '/bin/dash' }).stdout).toBe('plain []\n');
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
    expect(run(CLAMPED)).toEqual({ stdout: 'plain []\n', stderr: '', status: 0 });
  });
});

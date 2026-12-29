import { describe, it, expect, vi, afterAll } from 'vitest';
import { pinPlatform } from '@shared/__tests__/helpers/platform';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-hooksettings-test' },
  BrowserWindow: { getAllWindows: () => [] },
}));
vi.mock('../HookServer', () => ({
  hookServer: { port: 1234 },
  getHookPortFilePath: () => '/tmp/dash-hook-port',
}));

import { buildTaskHooks, taskContextHook } from '../taskHooks';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dash-hooks-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

type Hook = { type: string; command: string; async?: boolean };
type Entry = { matcher: string; hooks: Hook[] };

const taskHooks = (): Record<string, Entry[]> =>
  buildTaskHooks('task-1').hooks as Record<string, Entry[]>;

/** Run a hook's command under sh against a local server; what it got and printed. */
async function run(command: string, env: Record<string, string>, status = 200) {
  const http = await import('http');
  const { execFile } = await import('child_process');
  const got: Array<{ url: string; headers: Record<string, unknown>; body: string }> = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      got.push({ url: req.url!, headers: req.headers, body });
      res.writeHead(status);
      res.end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const portFile = path.join(dir, 'port');
  fs.writeFileSync(portFile, String((server.address() as { port: number }).port));
  const cmd = command.replace('/tmp/dash-hook-port', portFile);
  try {
    const out = await new Promise<string>((resolve, reject) => {
      const child = execFile(
        'sh',
        ['-c', cmd],
        { env: { PATH: process.env.PATH, CLAUDE_PROJECT_DIR: dir, ...env } },
        (err, stdout) => (err ? reject(err) : resolve(stdout)),
      );
      // EPIPE where the command ends without reading its input, as a stand-in curl may.
      child.stdin!.on('error', () => {});
      child.stdin!.end('{"transcript_path":"/x.jsonl"}');
    });
    return { got, out };
  } finally {
    server.close();
  }
}

describe('the inbox hooks', () => {
  const hooks = taskHooks();

  it('SessionStart reports the inbox for every source, beside the clear/compact idle hooks', () => {
    expect(hooks.SessionStart!.map((e) => e.matcher)).toEqual(['clear', 'compact', '']);
    const [inbox] = hooks.SessionStart![2]!.hooks;
    expect(inbox!.command).toContain('/hook/inbox?ptyId=task-1');
    expect(inbox!.async).toBe(true);
    // The clear/compact entries post to session-start, which sets idle; no inbox there.
    expect(hooks.SessionStart![0]!.hooks[0]!.command).not.toContain('X-Dash-Messaging');
  });

  it("has Claude Code wait for the session's end to be posted", () => {
    expect(hooks.SessionEnd![0]!.hooks[0]!.async).toBeUndefined();
  });

  it('writes only hook events Claude Code knows, and no new hook fields', () => {
    const known = new Set([
      'Stop',
      'UserPromptSubmit',
      'Notification',
      'PreToolUse',
      'PostToolUse',
      'PostToolUseFailure',
      'PreCompact',
      'PostCompact',
      'StopFailure',
      'SessionStart',
      'SessionEnd',
      'SubagentStart',
      'SubagentStop',
      'Elicitation',
      'ElicitationResult',
      'PermissionRequest',
    ]);
    for (const [event, entries] of Object.entries(hooks)) {
      expect(known.has(event), event).toBe(true);
      for (const e of entries) {
        for (const h of e.hooks) {
          for (const key of Object.keys(h)) expect(['type', 'command', 'async']).toContain(key);
        }
      }
    }
  });
});

/** The hooks that report the session's inbox. */
const inboxHooks = () => {
  const hooks = taskHooks();
  return [
    { url: '/hook/busy?ptyId=task-1', command: hooks.UserPromptSubmit![0]!.hooks[0]!.command },
    { url: '/hook/inbox?ptyId=task-1', command: hooks.SessionStart![2]!.hooks[0]!.command },
  ];
};

// A Windows curl can't open the fd the other form hands it.
const forms: NodeJS.Platform[] = process.platform === 'win32' ? ['win32'] : ['linux', 'win32'];

describe.each(forms)('the hook commands as written on %s', (platform) => {
  pinPlatform(platform);

  // Git Bash turns a variable that looks like a POSIX path into a Windows one.
  const socket = process.platform === 'win32' ? '\\\\.\\pipe\\a b' : '/tmp/a b.sock';

  it('send both headers under sh, only the prompt hook printing the answer (stdout is context)', async () => {
    for (const { url, command } of inboxHooks()) {
      const { got, out } = await run(command, {
        CLAUDE_CODE_MESSAGING_SOCKET: socket,
        CLAUDE_CODE_MESSAGING_TOKEN: 'tok',
      });
      expect(out).toBe(url.startsWith('/hook/busy') ? 'ok' : '');
      expect(got).toHaveLength(1);
      expect(got[0]!.url).toBe(url);
      expect(got[0]!.body).toBe('{"transcript_path":"/x.jsonl"}');
      expect(got[0]!.headers['x-dash-messaging-socket']).toBe(socket);
      expect(got[0]!.headers['x-dash-messaging-token']).toBe('tok');
    }
  });

  it('print nothing of a refusal', async () => {
    for (const { command } of inboxHooks()) expect((await run(command, {}, 413)).out).toBe('');
  });

  it("never put the token in curl's argv, which any process can read", async () => {
    const argvFile = path.join(dir, 'argv');
    for (const { url, command } of inboxHooks()) {
      await run(`curl() { printf '%s\\n' "$@" > "$ARGV_FILE"; }\n${command}`, {
        ARGV_FILE: argvFile,
        CLAUDE_CODE_MESSAGING_SOCKET: socket,
        CLAUDE_CODE_MESSAGING_TOKEN: 'secret-token',
      });
      const argv = fs.readFileSync(argvFile, 'utf8');
      expect(argv).toContain(url);
      expect(argv).not.toContain('secret-token');
    }
  });

  it('post as their own task, whatever the session inherited', async () => {
    const { hooks: all, statusLine } = buildTaskHooks('task-1');
    const commands = [
      ...Object.values(all).flatMap((entries) => entries.flatMap((e) => e.hooks)),
      statusLine,
    ].map((h) => (h as Hook).command);
    for (const command of new Set(commands)) {
      const { got } = await run(command, { DASH_TASK_ID: 'task-2', CLAUDE_PROJECT_DIR: '/other' });
      expect(got.map((g) => new URL(g.url, 'http://x').searchParams.get('ptyId'))).toEqual([
        'task-1',
      ]);
    }
  });

  it.each([
    ['unset', {}],
    ['empty', { CLAUDE_CODE_MESSAGING_SOCKET: '', CLAUDE_CODE_MESSAGING_TOKEN: '' }],
  ])('still post, with no inbox headers, when both variables are %s', async (_, env) => {
    for (const { command } of inboxHooks()) {
      const { got } = await run(command, env);
      expect(got).toHaveLength(1);
      expect(got[0]!.headers).not.toHaveProperty('x-dash-messaging-socket');
      expect(got[0]!.headers).not.toHaveProperty('x-dash-messaging-token');
    }
  });
});

describe('taskContextHook', () => {
  const shells = [
    { shell: 'sh', args: ['-c'], isHere: true },
    // Where a Windows without Git Bash runs its hooks.
    {
      shell: 'powershell.exe',
      args: ['-NoProfile', '-Command'],
      isHere: process.platform === 'win32',
    },
  ];
  it.each(shells.filter(({ isHere }) => isHere))(
    "prints the task's context as SessionStart output under $shell, every character of it",
    ({ shell, args }) => {
      const context = `Fix "it" — don't break $HOME, æøå, 日本 ✓`;
      const out = execFileSync(shell, [...args, taskContextHook(context).command], {
        encoding: 'utf8',
      });
      expect(JSON.parse(out)).toEqual({
        hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context },
      });
    },
  );
});

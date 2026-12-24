import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { windowsLacks } from '@shared/__tests__/helpers/platform';
import { execFile, execFileSync, spawn } from 'child_process';
import * as http from 'http';
import { z } from 'zod';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writeDashctl } from '../dashctl';
import { controlPaths } from '../paths';
import { initTokens, tokenFor, verify } from '../tokens';
import { dashSessionAccess, setReadOnlyCapabilities } from '../taskAccess';
import { ControlServer } from '../server';
import { ControlError, createRegistry, defineCapability, type StreamSink } from '../registry';
import { fakeLookups, makeProject, makeTask, NO_DASHCTL } from './fixtures';

let userData: string;

beforeEach(() => {
  userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dash control-'));
});
afterEach(() => fs.rmSync(userData, { recursive: true, force: true }));

describe('writeDashctl', () => {
  it.skipIf(windowsLacks('file modes'))(
    'writes an executable dashctl alone in its folder, for a PATH',
    () => {
      const paths = controlPaths(userData);
      expect(writeDashctl(userData)).toBe(paths.dashctl);
      expect(fs.readdirSync(paths.cliBinDir)).toEqual(['dashctl']);
      expect(fs.statSync(paths.dashctl).mode & 0o777).toBe(0o755);
      expect(fs.readFileSync(paths.dashctl, 'utf8').startsWith('#!/bin/sh\n')).toBe(true);
    },
  );
});

describe('dashSessionAccess', () => {
  it('is nothing without Dash access', () => {
    initTokens(userData);
    expect(dashSessionAccess({ id: 't1', dashAccess: false })).toBeNull();
  });

  it("gives the task's caller and token, and allows the read-only commands", () => {
    initTokens(userData);
    setReadOnlyCapabilities(['tasks.list', 'review.drafts_list', 'show']);
    const access = dashSessionAccess({ id: 't1', dashAccess: true })!;
    expect(access.env).toEqual({
      DASH_CALLER: 'task:t1',
      DASH_TOKEN: tokenFor({ kind: 'task', taskId: 't1' }),
      // The control folder of the Dash the token is from, whichever dashctl runs.
      DASH_CONTROL_DIR: controlPaths(userData).dir,
    });
    expect(verify(access.env.DASH_TOKEN!, { kind: 'task', taskId: 't1' })).toBe(true);
    const { dashctl } = controlPaths(userData);
    // By name, and by the quoted path the dash skill gives as a fallback.
    expect(access.allow).toEqual([
      'Bash(dashctl tasks list:*)',
      'Bash(dashctl review drafts-list:*)',
      'Bash(dashctl show:*)',
      `Bash("${dashctl}" tasks list:*)`,
      `Bash("${dashctl}" review drafts-list:*)`,
      `Bash("${dashctl}" show:*)`,
    ]);
    expect(access.dashctl).toBe(dashctl);
  });

  it.skipIf(NO_DASHCTL)(
    "puts dashctl's folder on PATH through CLAUDE_ENV_FILE, spaces and all",
    () => {
      initTokens(userData);
      writeDashctl(userData);
      const [hook] = dashSessionAccess({ id: 't1', dashAccess: true })!.sessionStart;
      const envFile = path.join(userData, 'env.sh');
      // A resume runs it again into the same file: one line, not two.
      for (let i = 0; i < 2; i++) {
        execFileSync('sh', ['-c', hook!.command], {
          env: { ...process.env, CLAUDE_ENV_FILE: envFile },
        });
      }
      expect(fs.readFileSync(envFile, 'utf8').trimEnd().split('\n')).toHaveLength(1);
      // What Claude Code does before each Bash command: run the file, then the command.
      const found = execFileSync('sh', ['-c', `. "${envFile}"; command -v dashctl`], {
        encoding: 'utf8',
        env: { PATH: '/usr/bin:/bin' },
      });
      expect(found.trim()).toBe(controlPaths(userData).dashctl);
      // No CLAUDE_ENV_FILE: a no-op that still succeeds.
      expect(() =>
        execFileSync('sh', ['-c', hook!.command], { env: { PATH: '/usr/bin:/bin' } }),
      ).not.toThrow();
    },
  );
});

describe.skipIf(NO_DASHCTL)('the dashctl script, finding Dash', { timeout: 20_000 }, () => {
  let other: string;
  beforeEach(() => {
    other = fs.mkdtempSync(path.join(os.tmpdir(), 'dash other-'));
  });
  afterEach(() => fs.rmSync(other, { recursive: true, force: true }));

  const run = (dashctl: string, env: Record<string, string | undefined>) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
      execFile(
        dashctl,
        ['tasks', 'list'],
        { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...env } },
        (err, stdout, stderr) => resolve({ code: err ? Number(err.code) : 0, stdout, stderr }),
      ),
    );

  it("asks the Dash the session's token is from, whichever Dash's dashctl is first on PATH", async () => {
    // Another Dash (closed: no port) wrote the dashctl the session finds first;
    // this one gave the session its access and listens.
    const firstOnPath = writeDashctl(other);
    initTokens(userData);
    const access = dashSessionAccess({ id: 't1', dashAccess: true })!;
    const asked: http.IncomingHttpHeaders[] = [];
    const listener = http.createServer((req, res) => {
      asked.push(req.headers);
      req.resume().on('end', () => res.writeHead(200).end('asked'));
    });
    await new Promise<void>((r) => listener.listen(0, '127.0.0.1', r));
    try {
      fs.writeFileSync(
        controlPaths(userData).port,
        String((listener.address() as { port: number }).port),
      );
      expect(await run(firstOnPath, access.env)).toEqual({
        code: 0,
        stdout: 'asked\n',
        stderr: '',
      });
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({
        'x-dash-caller': 'task:t1',
        authorization: `Bearer ${access.env.DASH_TOKEN}`,
      });
    } finally {
      await new Promise((r) => listener.close(r));
    }
  });

  it("says the session's own Dash isn't running, with the restart that moves it; the orchestrator just hears Dash isn't", async () => {
    const dashctl = writeDashctl(userData);
    const task = { DASH_CALLER: 'task:t1', DASH_TOKEN: 'x' };
    const notRunning = `dashctl: the Dash that started this session isn't running (its folder: ${controlPaths(userData).dir}). Restart the session from the Dash you're using: run \`dashctl tasks restart t1\` outside the task.\n`;
    // No port file, then a port nothing listens on (1).
    expect(await run(dashctl, task)).toEqual({ code: 1, stdout: '', stderr: notRunning });
    fs.writeFileSync(controlPaths(userData).port, '1\n');
    expect(await run(dashctl, task)).toEqual({ code: 1, stdout: '', stderr: notRunning });
    fs.rmSync(controlPaths(userData).port);
    expect(await run(dashctl, {})).toEqual({
      code: 1,
      stdout: '',
      stderr: 'dashctl: Dash is not running. Open Dash and try again.\n',
    });
  });
});

/** A spawned dashctl is slow to print under CPU load (parallel suites): wait
 *  for its output well past `waitFor`'s 1 s default, inside a test timeout
 *  that leaves room for it. */
const OUTPUT = { timeout: 5000, interval: 20 };

describe.skipIf(NO_DASHCTL)(
  'the dashctl script, against a running Dash',
  { timeout: 20_000 },
  () => {
    const taskId = 't1';
    let server: ControlServer;
    let feed: StreamSink | null;
    let endFeed: (err?: Error) => void;

    beforeEach(async () => {
      initTokens(userData);
      const registry = createRegistry(
        fakeLookups(
          [makeProject({ id: 'pA' })],
          [makeTask({ id: taskId, projectId: 'pA', dashAccess: true })],
        ),
      );
      registry.register(
        defineCapability({
          name: 'feed.say',
          summary: 'Say it back',
          input: z.object({ text: z.string(), fail: z.boolean().optional() }),
          callers: ['task'],
          readOnly: true,
          cli: { args: ['text'], stdin: 'text' },
          handler: async (_ctx, input) => {
            if (input.fail) throw new ControlError(409, 'not today');
            return { text: input.text };
          },
        }),
      );
      registry.register(
        defineCapability({
          name: 'feed.follow',
          summary: 'Stream lines until ended',
          input: z.object({}),
          callers: ['task'],
          readOnly: true,
          stream: true,
          handler: async (_ctx, _input, stream) => {
            feed = stream;
            stream.emit({ n: 0 });
            await new Promise<void>(
              (resolve, reject) => (endFeed = (err) => (err ? reject(err) : resolve())),
            );
          },
        }),
      );
      feed = null;
      server = new ControlServer({
        userDataDir: userData,
        registry,
        isOrchestratorAllowed: () => false,
        requestOrchestratorAccess: async () => false,
        build: { version: '0.0.0-test', packaged: true },
        cli: { mainCheckout: () => null },
      });
      await server.start();
      writeDashctl(userData);
    });
    afterEach(() => server.stop());

    const env = () => ({
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      DASH_CONTROL_DIR: controlPaths(userData).dir,
      DASH_CALLER: `task:${taskId}`,
      DASH_TOKEN: tokenFor({ kind: 'task', taskId }),
    });
    const run = (...argv: string[]) =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
        execFile(controlPaths(userData).dashctl, argv, { env: env() }, (err, stdout, stderr) =>
          resolve({ code: err ? Number(err.code) : 0, stdout, stderr }),
        );
      });

    it('prints an answer to stdout, usage to stderr (exit 2) and a refusal to stderr (exit 1)', async () => {
      expect(await run('feed', 'say', 'hi')).toEqual({ code: 0, stdout: 'hi\n', stderr: '' });
      expect(await run('feed', 'say', 'hi', '--bogus')).toMatchObject({
        code: 2,
        stdout: '',
        stderr: expect.stringMatching(/^dashctl feed say: unknown flag --bogus/),
      });
      expect(await run('feed', 'say', 'hi', '--fail')).toEqual({
        code: 1,
        stdout: '',
        stderr: 'dashctl feed say: not today\n',
      });
    });

    it("says another Dash started the session when the task's token isn't this Dash's", async () => {
      // Another data dir's secret: the installed app's token, run against a dev build.
      const other = fs.mkdtempSync(path.join(os.tmpdir(), 'dash other-'));
      try {
        initTokens(other);
        const foreign = tokenFor({ kind: 'task', taskId });
        initTokens(userData);
        const res = await new Promise<{ code: number; stderr: string }>((resolve) =>
          execFile(
            controlPaths(userData).dashctl,
            ['feed', 'say', 'hi'],
            { env: { ...env(), DASH_TOKEN: foreign } },
            (err, _stdout, stderr) => resolve({ code: err ? Number(err.code) : 0, stderr }),
          ),
        );
        expect(res.code).toBe(1);
        expect(res.stderr).toMatch(/^dashctl: Dash refused this session's token/);
        expect(res.stderr).toContain(`run \`dashctl tasks restart ${taskId}\` outside the task`);
      } finally {
        fs.rmSync(other, { recursive: true, force: true });
      }
    });

    it('sends stdin when Dash asks for it', async () => {
      const child = spawn(controlPaths(userData).dashctl, ['feed', 'say'], { env: env() });
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      child.stdin.end('from stdin\n');
      expect(await new Promise((resolve) => child.on('exit', resolve))).toBe(0);
      expect(stdout).toBe('from stdin\n');
    });

    it("ends Dash's stream when the script is killed", async () => {
      const child = spawn(controlPaths(userData).dashctl, ['feed', 'follow'], { env: env() });
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      await vi.waitFor(() => expect(stdout).toBe('{"n":0}\n'), OUTPUT);
      let aborted = false;
      feed!.signal.addEventListener('abort', () => (aborted = true));
      const exited = new Promise((resolve) => child.on('exit', resolve));
      child.kill('SIGTERM');
      expect(await exited).toBe(143);
      await vi.waitFor(() => expect(aborted).toBe(true), OUTPUT);
    });

    it('prints a stream line by line as it comes, and exits 0 when it ends', async () => {
      const child = spawn(controlPaths(userData).dashctl, ['feed', 'follow'], { env: env() });
      let stdout = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
      await vi.waitFor(() => expect(stdout).toBe('{"n":0}\n'), OUTPUT);
      feed!.emit({ n: 1 });
      await vi.waitFor(() => expect(stdout).toBe('{"n":0}\n{"n":1}\n'), OUTPUT);
      endFeed();
      expect(await exited).toBe(0);
      expect(stdout).toBe('{"n":0}\n{"n":1}\n');
    });

    /** Start `feed follow`, wait for its first line; its output and exit as they come. */
    async function follow() {
      const child = spawn(controlPaths(userData).dashctl, ['feed', 'follow'], { env: env() });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
      const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
      await vi.waitFor(() => expect(stdout).toBe('{"n":0}\n'), OUTPUT);
      return { exited, out: () => ({ stdout, stderr }) };
    }

    it('exits 1 when a stream ends on an error line', async () => {
      const f = await follow();
      endFeed(new ControlError(403, 'access was turned off'));
      expect(await f.exited).toBe(1);
      expect(f.out().stdout).toBe(
        '{"n":0}\n{"error":"dashctl feed follow: access was turned off"}\n',
      );
    });

    it('exits 1, saying so, when Dash stops mid-stream', async () => {
      const f = await follow();
      await server.stop();
      expect(await f.exited).toBe(1);
      expect(f.out()).toEqual({
        stdout: '{"n":0}\n',
        stderr: 'dashctl: the stream ended: Dash stopped\n',
      });
    });
  },
);

describe.skipIf(NO_DASHCTL)('the dashctl script, against an answer cut off', () => {
  it('exits 1 and prints none of it', async () => {
    const net = await import('net');
    const server = net.createServer((socket) => {
      socket.once('data', () => {
        socket.write(
          'HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 100\r\n\r\npartial',
        );
        setTimeout(() => socket.destroy(), 50);
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const paths = controlPaths(userData);
    writeDashctl(userData);
    fs.writeFileSync(paths.port, String((server.address() as { port: number }).port));
    const res = await new Promise<{ code: number; stdout: string; stderr: string }>((resolve) =>
      execFile(
        paths.dashctl,
        ['tasks', 'list'],
        {
          env: {
            PATH: process.env.PATH ?? '/usr/bin:/bin',
            DASH_CONTROL_DIR: paths.dir,
            DASH_CALLER: 'task:t1',
            DASH_TOKEN: 'x',
          },
        },
        (err, stdout, stderr) => resolve({ code: err ? Number(err.code) : 0, stdout, stderr }),
      ),
    );
    server.close();
    expect(res.code).toBe(1);
    expect(res.stdout).toBe('');
    expect(res.stderr).toMatch(/^dashctl: the answer was cut off/);
  });
});

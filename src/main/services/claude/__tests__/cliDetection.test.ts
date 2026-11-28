import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devClaudeBinOverride } from '../cliDetection';

// `promisify(execFile)` on a plain mock resolves with the callback's value, so
// the mock hands back `{ stdout }` the way the real custom promisify does.
const fake = vi.hoisted(() => ({
  calls: [] as { cmd: string; args: string[]; opts?: { timeout?: number } }[],
  answers: {} as Record<string, string | Error>,
  capture: vi.fn(),
  reportFindings: vi.fn(),
}));

vi.mock('child_process', () => ({
  execFile: (
    cmd: string,
    args: string[],
    optsOrCb: unknown,
    maybeCb?: (err: unknown, out?: unknown) => void,
  ) => {
    const cb = (maybeCb ?? optsOrCb) as (err: unknown, out?: unknown) => void;
    const opts = maybeCb ? (optsOrCb as { timeout?: number }) : undefined;
    fake.calls.push({ cmd, args, opts });
    const answer = fake.answers[cmd] ?? new Error(`ENOENT ${cmd}`);
    if (answer instanceof Error) cb(answer);
    else cb(null, { stdout: answer, stderr: '' });
  },
}));
vi.mock('@main/services/telemetry/TelemetryService', () => ({
  TelemetryService: { capture: fake.capture },
}));
vi.mock('@main/claudeContract/driftReporter', () => ({ reportFindings: fake.reportFindings }));

const { capture, reportFindings } = fake;
const realPlatform = process.platform;
const realArgv = process.argv;
const setPlatform = (value: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value, configurable: true });

async function load() {
  vi.resetModules();
  const detection = await import('../cliDetection');
  const versions = await import('@main/claudeContract/claudeVersions');
  return { ...detection, versions };
}

beforeEach(() => {
  fake.calls = [];
  fake.answers = {};
  capture.mockClear();
  reportFindings.mockClear();
  setPlatform('darwin');
  process.argv = realArgv.filter((a) => a !== '--dev');
  delete process.env.DASH_CLAUDE_BIN;
});

afterEach(() => {
  setPlatform(realPlatform);
  process.argv = realArgv;
  delete process.env.DASH_CLAUDE_BIN;
});

describe('cliDetection', () => {
  it('detect is memoised: two calls run one probe', async () => {
    fake.answers = { which: '/bin/claude\n', '/bin/claude': '2.1.300 (Claude Code)\n' };
    const m = await load();
    await Promise.all([m.detectClaudeCli(), m.detectClaudeCli()]);
    await m.detectClaudeCli();
    expect(fake.calls.map((c) => c.cmd)).toEqual(['which', '/bin/claude']);
  });

  it('each probe gives up after its timeout, so a session start never hangs on it', async () => {
    fake.answers = { which: '/bin/claude\n', '/bin/claude': '2.1.300 (Claude Code)\n' };
    const m = await load();
    await m.detectClaudeCli();
    expect(fake.calls.map((c) => c.opts?.timeout)).toEqual([
      m.CLI_PROBE_TIMEOUT_MS,
      m.CLI_PROBE_TIMEOUT_MS,
    ]);
  });

  it('redetect probes again', async () => {
    fake.answers = { which: '/bin/claude\n', '/bin/claude': '2.1.300 (Claude Code)\n' };
    const m = await load();
    await m.detectClaudeCli();
    fake.answers['/bin/claude'] = '2.1.301 (Claude Code)\n';
    await m.redetectClaudeCli();
    expect(fake.calls).toHaveLength(4);
    expect(m.claudeCli().version).toBe('2.1.301 (Claude Code)');
  });

  it('a missing CLI caches installed: false and sends claude_cli_missing once per run', async () => {
    const m = await load();
    await m.detectClaudeCli();
    expect(m.claudeCli()).toEqual({ installed: false, version: null, path: null });
    await m.redetectClaudeCli();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith('claude_cli_missing');
    expect(reportFindings).not.toHaveBeenCalled();
  });

  it('a found CLI reports cli-version findings and sets the installed version', async () => {
    fake.answers = {
      which: '/usr/local/bin/claude\n',
      '/usr/local/bin/claude': '2.1.300 (Claude Code)\n',
    };
    const m = await load();
    await m.detectClaudeCli();
    expect(m.claudeCli()).toEqual({
      installed: true,
      version: '2.1.300 (Claude Code)',
      path: '/usr/local/bin/claude',
    });
    expect(m.versions.claudeVersionFor()).toBe('2.1.300');
    expect(reportFindings).toHaveBeenCalledWith('cli-version', expect.any(Array), '2.1.300');
    expect(capture).not.toHaveBeenCalled();
  });

  it('the dev override path skips which/where', async () => {
    process.argv = [...realArgv, '--dev'];
    process.env.DASH_CLAUDE_BIN = '/tmp/fake-claude';
    fake.answers = { '/tmp/fake-claude': '9.9.9 (Claude Code)\n' };
    const m = await load();
    await m.detectClaudeCli();
    expect(fake.calls.map((c) => c.cmd)).toEqual(['/tmp/fake-claude']);
    expect(m.claudeCli().path).toBe('/tmp/fake-claude');
  });

  it('on win32 the version runs through cmd.exe /c', async () => {
    setPlatform('win32');
    fake.answers = {
      'where.exe': 'C:\\npm\\claude.cmd\r\nC:\\other\\claude\r\n',
      'cmd.exe': '2.1.300 (Claude Code)\r\n',
    };
    const m = await load();
    await m.detectClaudeCli();
    expect(fake.calls.map(({ cmd, args }) => ({ cmd, args }))).toEqual([
      { cmd: 'where.exe', args: ['claude'] },
      { cmd: 'cmd.exe', args: ['/c', 'C:\\npm\\claude.cmd', '--version'] },
    ]);
    expect(m.claudeCli()).toEqual({
      installed: true,
      version: '2.1.300 (Claude Code)',
      path: 'C:\\npm\\claude.cmd',
    });
  });
});

describe('devClaudeBinOverride', () => {
  it('names DASH_CLAUDE_BIN on a dev run only', () => {
    const env = { DASH_CLAUDE_BIN: '/tmp/claude-wrapper' };
    expect(devClaudeBinOverride(['electron', 'entry.js', '--dev'], env)).toBe(
      '/tmp/claude-wrapper',
    );
    expect(devClaudeBinOverride(['Dash'], env)).toBeNull();
    expect(devClaudeBinOverride(['electron', '--dev'], {})).toBeNull();
  });
});

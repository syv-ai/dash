import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { telemetryService } from '@main/services/telemetry';
import { ghRefusal } from '../forgeErrors';
import { getGithubIssue } from '../githubCli';

const fake = vi.hoisted(() => ({
  userData: '',
  /** What gh does with a call of Dash's, and with `--version`: prints, or fails. */
  call: '' as string | Error,
  version: '' as string | Error,
  versionAsks: 0,
  sent: [] as { error: Error & { cause?: Error }; properties: Record<string, unknown> }[],
}));

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: () => fake.userData,
    getVersion: () => '0.0.0',
    getAppPath: () => '/app',
  },
}));

vi.mock('posthog-node', () => ({
  PostHog: class {
    capture() {}
    captureException(error: Error, _id: string, properties: Record<string, unknown>) {
      fake.sent.push({ error, properties });
    }
    async flush() {}
    async shutdown() {}
  },
}));

vi.mock('child_process', async (actual) => ({
  ...(await actual<typeof import('child_process')>()),
  // `promisify(execFile)` resolves `{ stdout, stderr }` only through execFile's custom promisify.
  execFile: Object.assign(() => undefined, {
    [Symbol.for('nodejs.util.promisify.custom')]: async (_cmd: string, args: string[]) => {
      const isVersion = args[0] === '--version';
      if (isVersion) fake.versionAsks++;
      const answer = isVersion ? fake.version : fake.call;
      if (answer instanceof Error) throw answer;
      return { stdout: answer, stderr: '' };
    },
  }),
}));

const exited = (stderr: string) =>
  Object.assign(new Error('Command failed: gh …'), { code: 1, stderr, stdout: '' });
const UNREAD = exited('Unknown JSON field: "canary"\nAvailable fields:\n  assignees\n');
const ISSUE = JSON.stringify({ number: 7, title: 't', labels: [], assignees: [] });
/** As gh prints it, `version` in both lines. */
const printed = (version: string) =>
  `gh version ${version} (2026-11-25)\nhttps://github.com/cli/cli/releases/tag/v${version}\n`;

let root = '';
let installs = 0;
/** Puts a gh of its own on PATH, which says `version` when asked. */
const install = (version: string | Error) => {
  const bin = join(root, `bin-${installs++}`);
  mkdirSync(bin);
  const file = join(bin, process.platform === 'win32' ? 'gh.exe' : 'gh');
  writeFileSync(file, '', { mode: 0o755 });
  vi.stubEnv('PATH', bin);
  fake.version = version;
  return file;
};

/** A call's failure, as its caller is given it. */
const failure = () =>
  getGithubIssue('/repo', 7).then(
    () => null,
    (err: unknown) => err,
  );

let places = 0;
/** What the client is given of `error`, each from a place of its own, as one place is throttled. */
const report = (error: unknown) => {
  expect(telemetryService.captureException(error, { source: `test.${places++}` })).toBe(true);
  return fake.sent.at(-1)!;
};
const reportedVersion = async () => report(await failure()).properties.gh_version;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'dash-gh-version-'));
  fake.userData = root;
  delete process.env.TELEMETRY_ENABLED;
  telemetryService.initialize();
});
beforeEach(() => {
  fake.call = UNREAD;
  fake.versionAsks = 0;
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await telemetryService.shutdown();
  rmSync(root, { recursive: true, force: true });
});

describe("gh's version in an error report", () => {
  it("goes with a call gh couldn't read, reported itself or as the cause of a refusal", async () => {
    install(printed('2.106.0'));
    const bare = report(await failure());
    const wrapped = report(ghRefusal(await failure()));
    expect(bare.properties.gh_version).toBe('2.106.0');
    expect(wrapped.properties.gh_version).toBe('2.106.0');
    const { message, stack, cause } = wrapped.error;
    const words = [message, stack, cause!.message, cause!.stack];
    expect(JSON.stringify([words, wrapped.properties])).not.toMatch(/canary|2026-11-25/);
  });

  it("isn't asked for by a call that works or is refused, nor sent with another fault", async () => {
    install(printed('2.106.0'));
    fake.call = ISSUE;
    expect(await failure()).toBeNull();
    fake.call = exited('error connecting to api.github.com\n');
    expect(report(await failure()).properties).not.toHaveProperty('gh_version');
    expect(report(new TypeError('x')).properties).not.toHaveProperty('gh_version');
    expect(fake.versionAsks).toBe(0);
  });

  it('is asked once, by calls refused side by side too, until gh is updated', async () => {
    const file = install(printed('2.40.1'));
    await Promise.all([failure(), failure()]);
    expect(await reportedVersion()).toBe('2.40.1');
    expect(fake.versionAsks).toBe(1);

    // Updated in place, then through a link or folder that leads elsewhere.
    fake.version = printed('2.106.0');
    utimesSync(file, new Date(), new Date(Date.now() + 60_000));
    expect(await reportedVersion()).toBe('2.106.0');
    install(printed('2.107.0'));
    expect(await reportedVersion()).toBe('2.107.0');
    expect(fake.versionAsks).toBe(3);
  });

  it.each([
    ["a distribution's build", printed('2.4.0+dfsg1'), '2.4.0'],
    ['a build between releases', printed('2.106.0-12-gcanary'), '2.106.0'],
    ['a build of no release', 'gh version DEV\n', 'unknown'],
    ['a number no release has', printed('2.106.1234567'), 'unknown'],
    ["another program's words", 'canary 2.106.0\n', 'unknown'],
  ])('is the numbers alone, or unknown: %s', async (_what, says, version) => {
    install(says);
    expect(await reportedVersion()).toBe(version);
  });

  it("is unknown when gh can't be asked, and asked for again the next time", async () => {
    install(Object.assign(new Error('Command failed'), { killed: true }));
    expect(await reportedVersion()).toBe('unknown');
    fake.version = printed('2.106.0');
    expect(await reportedVersion()).toBe('2.106.0');
  });
});

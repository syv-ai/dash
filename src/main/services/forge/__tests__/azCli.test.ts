import { EventEmitter } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { azInvocation, azToken, forgetAzAnswers } from '../azCli';
import { orgTenant } from '../adoTenant';
import { adoRequest, AdoRequestError, AzureDevOpsService } from '../AzureDevOpsService';

/** How the fake `az` ends: printing `stdout` and exiting, a spawn error's code, or spawn throwing. */
type End =
  | { exit: number | null; signal?: string; stdout?: string }
  | { error: string }
  | { throws: true };

const fake = vi.hoisted(() => ({
  calls: [] as { cmd: string; args: string[]; verbatim: unknown }[],
  end: { exit: 0 } as End,
}));

vi.mock('child_process', async (actual) => ({
  ...(await actual<typeof import('child_process')>()),
  spawn: (cmd: string, args: string[], opts: { windowsVerbatimArguments?: unknown }) => {
    fake.calls.push({ cmd, args, verbatim: opts.windowsVerbatimArguments });
    const end = fake.end;
    if ('throws' in end) throw new Error('spawn EMFILE');
    const stdout = Object.assign(new EventEmitter(), { setEncoding: () => {} });
    const child = Object.assign(new EventEmitter(), { stdout });
    queueMicrotask(() => {
      if ('error' in end) {
        child.emit('error', Object.assign(new Error(end.error), { code: end.error }));
        return;
      }
      if (end.stdout) stdout.emit('data', end.stdout);
      child.emit('close', end.exit, end.signal ?? null);
    });
    return child;
  },
}));

const TENANT = '72f988bf-86f1-41af-91ab-2d7cd011db47';
const HOUR = 60 * 60_000;

/** az's answer for a token expiring `inMs` from now. */
const tokenJson = (token: string, inMs = HOUR) =>
  JSON.stringify({
    accessToken: token,
    expires_on: Math.floor((Date.now() + inMs) / 1000),
    tenant: TENANT,
    tokenType: 'Bearer',
  });

const signedIn = (token = 'entra-token', inMs = HOUR): End => ({
  exit: 0,
  stdout: tokenJson(token, inMs),
});

/** A fresh answer from az, as `end`. */
const tokenOn = (end: End, tenant: string | null = null) => {
  fake.end = end;
  forgetAzAnswers();
  return azToken(tenant);
};

const realPlatform = process.platform;
const onPlatform = (platform: NodeJS.Platform) =>
  Object.defineProperty(process, 'platform', { value: platform });

beforeAll(() => vi.useFakeTimers({ toFake: ['Date'] }));
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  fake.calls = [];
  fake.end = { exit: 0 };
  forgetAzAnswers();
});
afterEach(() => {
  onPlatform(realPlatform);
  vi.unstubAllGlobals();
});

describe('azToken', () => {
  it('asks core az for an Azure DevOps token for the tenant, and reads it with its expiry', async () => {
    const answer = await tokenOn(signedIn('t1'), TENANT);
    expect(answer).toMatchObject({ status: 'signed-in', token: 't1' });
    expect(fake.calls.at(-1)?.args).toEqual([
      'account',
      'get-access-token',
      '--resource',
      '499b84ac-1321-427f-aa17-267ca6975798',
      '--tenant',
      TENANT,
      '--output',
      'json',
    ]);
  });

  it("reads an older az's local expiresOn when it gives no expires_on", async () => {
    const at = new Date(Date.now() + HOUR);
    const local = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}:00.000000`;
    const answer = await tokenOn({
      exit: 0,
      stdout: JSON.stringify({ accessToken: 'old', expiresOn: local }),
    });
    expect(answer.status === 'signed-in' && Math.abs(answer.expiresAt - at.getTime())).toBeLessThan(
      60_000,
    );
  });

  it('puts only a GUID on the command line as the tenant', async () => {
    await tokenOn(signedIn(), 'evil & calc');
    expect(fake.calls.at(-1)?.args).not.toContain('--tenant');
  });

  it('reads az not found as missing and a non-zero exit as signed out', async () => {
    expect(await tokenOn({ error: 'ENOENT' })).toEqual({ status: 'missing' });
    expect(await tokenOn({ exit: 1 })).toEqual({ status: 'signed-out' });
  });

  it("says nothing of the login when az didn't finish, couldn't start, or printed no token", async () => {
    expect(await tokenOn({ exit: null, signal: 'SIGTERM' })).toEqual({ status: 'unknown' });
    expect(await tokenOn({ error: 'EACCES' })).toEqual({ status: 'unknown' });
    expect(await tokenOn({ throws: true })).toEqual({ status: 'unknown' });
    expect(await tokenOn({ exit: 0, stdout: 'not json' })).toEqual({ status: 'unknown' });
  });

  it('keeps a token until five minutes before it expires, one az per tenant meanwhile', async () => {
    fake.end = signedIn('t1');
    const [a, b] = await Promise.all([azToken(TENANT), azToken(TENANT)]);
    expect([a, b].map((t) => t.status === 'signed-in' && t.token)).toEqual(['t1', 't1']);
    await azToken(null);
    expect(fake.calls).toHaveLength(2);
    vi.setSystemTime(Date.now() + HOUR - 6 * 60_000);
    await azToken(TENANT);
    expect(fake.calls).toHaveLength(2);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    fake.end = signedIn('t2');
    expect(await azToken(TENANT)).toMatchObject({ token: 't2' });
    expect(fake.calls).toHaveLength(3);
  });

  it('keeps an answer without a token for the PR poll, and forgets it when told', async () => {
    fake.end = { exit: 1 };
    await azToken(TENANT);
    vi.setSystemTime(Date.now() + 29_000);
    fake.end = signedIn();
    expect(await azToken(TENANT)).toEqual({ status: 'signed-out' });
    forgetAzAnswers();
    expect(await azToken(TENANT)).toMatchObject({ status: 'signed-in' });
    expect(fake.calls).toHaveLength(2);
  });
});

describe('az on Windows', () => {
  it('runs az.cmd through cmd.exe as Node runs a shell, with fixed arguments', () => {
    expect(azInvocation(['account', 'show'], 'win32')).toEqual({
      file: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', '"az account show"'],
      verbatim: true,
    });
    expect(azInvocation(['account', 'show'], 'darwin')).toEqual({
      file: 'az',
      args: ['account', 'show'],
      verbatim: false,
    });
  });

  it("reads cmd.exe's command-not-found exit (9009) as missing", async () => {
    onPlatform('win32');
    expect(await tokenOn({ exit: 9009 })).toEqual({ status: 'missing' });
    expect(fake.calls.at(-1)?.verbatim).toBe(true);
  });
});

/** A fake Azure DevOps: the tenant header on every answer, `api`'s answer to the rest. */
function stubAdo(api: { status: number; body?: unknown }, tenant = TENANT) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const headers = { 'x-vss-resourcetenant': tenant, 'content-type': 'application/json' };
    if (!(init?.headers as Record<string, string> | undefined)?.Authorization) {
      return new Response(null, { status: 302, headers });
    }
    return new Response(JSON.stringify(api.body ?? {}), { status: api.status, headers });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const sentHeaders = (fetchMock: ReturnType<typeof stubAdo>, i: number) =>
  ((fetchMock.mock.calls[i] as unknown as [string, RequestInit])[1].headers ?? {}) as Record<
    string,
    string
  >;

let orgs = 0;
/** An organization no earlier test looked up: tenant lookups are kept for the run. */
const freshOrg = () => `https://dev.azure.com/org${++orgs}`;

describe("adoRequest's credential", () => {
  it('sends a saved PAT as Basic, and never asks az or the tenant', async () => {
    const fetchMock = stubAdo({ status: 200, body: { ok: 1 } });
    const access = {
      organizationUrl: freshOrg(),
      project: 'P',
      auth: { kind: 'pat' as const, pat: 'pat' },
    };
    await adoRequest(access, 'P/_apis/x');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentHeaders(fetchMock, 0).Authorization).toBe(
      'Basic ' + Buffer.from(':pat').toString('base64'),
    );
    expect(fake.calls).toHaveLength(0);
  });

  it("sends the Azure CLI's token as Bearer, for the tenant the organization names", async () => {
    const fetchMock = stubAdo({ status: 200, body: { ok: 1 } });
    fake.end = signedIn('entra');
    const access = { organizationUrl: freshOrg(), project: 'P', auth: { kind: 'az' as const } };
    expect(await adoRequest(access, 'P/_apis/x')).toEqual({ ok: 1 });
    // The tenant lookup goes anonymous, and isn't followed to a sign-in page.
    const [lookupUrl, lookup] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(lookupUrl).toBe(`${access.organizationUrl}/_apis/connectionData`);
    expect(lookup.headers).toBeUndefined();
    expect(lookup.redirect).toBe('manual');
    expect(sentHeaders(fetchMock, 1).Authorization).toBe('Bearer entra');
    expect(fake.calls[0]?.args).toContain(TENANT);
    // The next request reuses both.
    await adoRequest(access, 'P/_apis/y');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fake.calls).toHaveLength(1);
  });

  it("says why there's no token: az signed out or missing, each with its IPC code", async () => {
    stubAdo({ status: 200 });
    const access = { organizationUrl: freshOrg(), project: 'P', auth: { kind: 'az' as const } };
    fake.end = { exit: 1 };
    await expect(adoRequest(access, 'x')).rejects.toMatchObject({ code: 'AZ_SIGNED_OUT' });
    forgetAzAnswers();
    fake.end = { error: 'ENOENT' };
    await expect(adoRequest(access, 'x')).rejects.toMatchObject({ code: 'AZ_MISSING' });
  });

  it("marks a refused az token as az's, and names the CLI, not a PAT", async () => {
    stubAdo({ status: 401 });
    fake.end = signedIn('entra');
    const access = { organizationUrl: freshOrg(), project: 'P', auth: { kind: 'az' as const } };
    const err = (await adoRequest(access, 'x').catch((e: unknown) => e)) as AdoRequestError;
    expect(err).toBeInstanceOf(AdoRequestError);
    expect(err.auth).toBe('az');
    expect(err.message).toMatch(/Azure CLI/);
    expect(err.message).not.toMatch(/Personal Access Token/);
  });

  it('asks az for its default tenant when the organization names none', async () => {
    stubAdo({ status: 200 }, '00000000-0000-0000-0000-000000000000');
    fake.end = signedIn();
    const access = { organizationUrl: freshOrg(), project: 'P', auth: { kind: 'az' as const } };
    expect(await orgTenant(access.organizationUrl)).toBeNull();
    await adoRequest(access, 'x');
    expect(fake.calls[0]?.args).not.toContain('--tenant');
  });
});

describe('AzureDevOpsService.hasCredential', () => {
  it('has one with a PAT, or with an az login, and not without', async () => {
    stubAdo({ status: 200 });
    const org = freshOrg();
    expect(
      await AzureDevOpsService.hasCredential({
        organizationUrl: org,
        project: 'P',
        auth: { kind: 'pat', pat: 'p' },
      }),
    ).toBe(true);
    fake.end = { exit: 1 };
    const viaAz = { organizationUrl: org, project: 'P', auth: { kind: 'az' as const } };
    expect(await AzureDevOpsService.hasCredential(viaAz)).toBe(false);
    fake.end = signedIn();
    AzureDevOpsService.forgetCliAnswers();
    expect(await AzureDevOpsService.hasCredential(viaAz)).toBe(true);
  });
});

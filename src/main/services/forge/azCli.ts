import { spawn } from 'child_process';
import * as os from 'os';

/** Azure DevOps' Entra resource id: a token for it is what its REST API takes as a Bearer. */
const ADO_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798';

const TIMEOUT_MS = 30_000;

/** A token is asked again this long before it expires, so none is sent stale. */
const EXPIRY_MARGIN_MS = 5 * 60_000;

/** How long an answer without a token (signed out, missing) stands: the PR
 *  poll's period, as for gh's login check (`CLI_STATUS_TTL_MS`). */
const NO_TOKEN_TTL_MS = 30_000;

/** How long a token az gave no expiry for is kept. */
const UNDATED_TOKEN_MS = 5 * 60_000;

/** cmd.exe's exit status when it can't find the command. */
const WINDOWS_NOT_FOUND = 9009;

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether `az` can act for the person, as `GhCliStatus` says of gh. */
export type AzCliStatus = 'signed-in' | 'signed-out' | 'missing' | 'unknown';

/** az's answer: a token for Azure DevOps, or why there is none. */
export type AzToken =
  | { status: 'signed-in'; token: string; expiresAt: number }
  | { status: Exclude<AzCliStatus, 'signed-in'> };

/** Per tenant ('' for az's default), the last answer: joined while in flight,
 *  reused until `until`. In main's memory only: a token is never written. */
const answers = new Map<string, { until: number; answer: Promise<AzToken> }>();

/** Whether `tenant` is an Entra tenant id, the only text Dash puts on az's command line. */
export const isTenantId = (tenant: string): boolean => GUID.test(tenant);

/**
 * How to start `az args` on this platform. On Windows az is `az.cmd`, which
 * Node refuses to spawn without a shell since CVE-2024-27980 (EINVAL), so it
 * runs through cmd.exe as Node's own `shell: true` does (`/d /s /c "…"`,
 * verbatim). Every argument is a constant or a checked GUID: nothing cmd.exe
 * would read as syntax.
 */
export function azInvocation(
  args: string[],
  platform: NodeJS.Platform = process.platform,
): { file: string; args: string[]; verbatim: boolean } {
  if (platform !== 'win32') return { file: 'az', args, verbatim: false };
  return {
    file: process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"az ${args.join(' ')}"`],
    verbatim: true,
  };
}

/** When az says the token expires: `expires_on` (epoch seconds, az 2.54+),
 *  else `expiresOn` (local time); null when it says neither readably. */
function expiryOf(json: { expires_on?: unknown; expiresOn?: unknown }): number | null {
  if (typeof json.expires_on === 'number') return json.expires_on * 1000;
  if (typeof json.expiresOn === 'string') {
    const at = Date.parse(json.expiresOn.replace(' ', 'T'));
    if (!Number.isNaN(at)) return at;
  }
  return null;
}

/** The token in az's JSON, or null when there is none. */
function tokenFrom(stdout: string): Extract<AzToken, { status: 'signed-in' }> | null {
  try {
    const json = JSON.parse(stdout) as {
      accessToken?: unknown;
      expires_on?: unknown;
      expiresOn?: unknown;
    };
    if (typeof json.accessToken !== 'string' || !json.accessToken) return null;
    const expiresAt = expiryOf(json) ?? Date.now() + UNDATED_TOKEN_MS + EXPIRY_MARGIN_MS;
    return { status: 'signed-in', token: json.accessToken, expiresAt };
  } catch {
    return null;
  }
}

/** What az says on stderr when it has no login to refresh from: "Please
 *  run 'az login'", Entra's AADSTS errors (an expired or revoked session),
 *  MSAL's interaction_required. Any other failure (offline, a broken
 *  install) says nothing of the login. */
const SIGNED_OUT_SAYING = /az login|AADSTS\d+|interaction_required/i;

/** How much of az's stderr is read: enough for its error line. */
const STDERR_LIMIT = 8 * 1024;

/** Stop the az process (and on Windows the Python under cmd.exe, which a
 *  kill of cmd.exe alone would leave running). */
function stop(child: ReturnType<typeof spawn>): void {
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    }).on('error', () => child.kill());
  } else child.kill();
}

/** One `az account get-access-token` for Azure DevOps: a token, or why
 *  there is none, from its exit and what it says (`SIGNED_OUT_SAYING`). */
function runAz(tenant: string | null): Promise<AzToken> {
  const args = ['account', 'get-access-token', '--resource', ADO_RESOURCE];
  if (tenant) args.push('--tenant', tenant);
  args.push('--output', 'json');
  const how = azInvocation(args);
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(how.file, how.args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        // Not Dash's launch folder: Windows looks for az.cmd there before PATH.
        cwd: os.homedir(),
        windowsHide: true,
        windowsVerbatimArguments: how.verbatim,
        env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } as Record<string, string>,
      });
    } catch {
      resolve({ status: 'unknown' });
      return;
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child);
    }, TIMEOUT_MS);
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => (stdout += chunk));
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      if (stderr.length < STDERR_LIMIT) stderr += chunk.slice(0, STDERR_LIMIT - stderr.length);
    });
    child.on('error', (err: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      resolve({ status: err.code === 'ENOENT' ? 'missing' : 'unknown' });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut || signal || code === null) resolve({ status: 'unknown' });
      else if (code === 0) resolve(tokenFrom(stdout) ?? { status: 'unknown' });
      else if (code === WINDOWS_NOT_FOUND && process.platform === 'win32') {
        resolve({ status: 'missing' });
      } else resolve({ status: SIGNED_OUT_SAYING.test(stderr) ? 'signed-out' : 'unknown' });
    });
  });
}

/**
 * An Azure DevOps token from the Azure CLI's login for `tenant` (null: az's
 * default), or why there is none. `get-access-token` is core az (no
 * extension) and refreshes from az's own cache, so a signed-in person is
 * asked nothing. A token is kept until shortly before it expires, an answer
 * without one for `NO_TOKEN_TTL_MS`; one az at a time per tenant.
 */
export function azToken(tenant: string | null): Promise<AzToken> {
  const key = tenant ?? '';
  const held = answers.get(key);
  if (held && Date.now() < held.until) return held.answer;
  const answer = runAz(tenant && isTenantId(tenant) ? tenant : null);
  const entry = { until: Number.POSITIVE_INFINITY, answer };
  answers.set(key, entry);
  void answer.then((a) => {
    entry.until =
      a.status === 'signed-in' ? a.expiresAt - EXPIRY_MARGIN_MS : Date.now() + NO_TOKEN_TTL_MS;
  });
  return answer;
}

/** Forget az's answer for `tenant`: Azure DevOps refused its token, so the
 *  next request asks az again (and finds a new login without Check again). */
export function forgetAzAnswer(tenant: string | null): void {
  answers.delete(tenant ?? '');
}

/** Forget every answer az gave: the person says they signed in (or installed it). */
export function forgetAzAnswers(): void {
  answers.clear();
}

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { caught } from '@shared/caught';
import { writeFileAtomic } from '@main/utils/atomicWrite';
import { callerString, type Caller } from '@main/utils/callers';
import { controlPaths, type ControlPaths } from './paths';

/** HMACs of one secret: nothing per task is stored, and a session the supervisor
 *  froze keeps a valid token across restarts. Revocation is `dash_access` (scope.ts). */

let paths: ControlPaths | null = null;
let secret: Buffer | null = null;

/** Write `content` to `file` (0600, atomic), creating its directory. */
export function writePrivateFile(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeFileAtomic(file, content, { mode: 0o600 });
}

function loadOrCreateSecret(file: string): Buffer {
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (/^[0-9a-f]{64}$/.test(existing)) return Buffer.from(existing, 'hex');
  } catch (err) {
    // Absent: create below.
    caught('control.readSecret', err);
  }
  const fresh = crypto.randomBytes(32);
  writePrivateFile(file, fresh.toString('hex'));
  return fresh;
}

/** Point the token store at a userData dir, creating its secret if absent. */
export function initTokens(userDataDir: string): void {
  paths = controlPaths(userDataDir);
  secret = loadOrCreateSecret(paths.secret);
}

/** The control paths once `initTokens` ran (the control API started), else null. */
export function initializedPaths(): ControlPaths | null {
  return paths;
}

function requireInit(): { paths: ControlPaths; secret: Buffer } {
  if (!paths || !secret) throw new Error('control tokens used before initTokens()');
  return { paths, secret };
}

/** Hex HMAC-SHA256 of the caller string under the secret. */
export function tokenFor(caller: Caller): string {
  return crypto
    .createHmac('sha256', requireInit().secret)
    .update(callerString(caller))
    .digest('hex');
}

/** Constant-time check that `token` was minted for `caller`. */
export function verify(token: string, caller: Caller): boolean {
  const expected = Buffer.from(tokenFor(caller), 'utf8');
  const given = Buffer.from(token, 'utf8');
  if (given.length !== expected.length) return false;
  return crypto.timingSafeEqual(given, expected);
}

/** Write (enabled) or remove the orchestrator-token file dashctl reads outside a task. */
export function setOrchestratorFile(enabled: boolean): void {
  const { paths: p } = requireInit();
  if (enabled) {
    writePrivateFile(p.orchestratorToken, `${tokenFor({ kind: 'orchestrator' })}\n`);
  } else {
    fs.rmSync(p.orchestratorToken, { force: true });
  }
}

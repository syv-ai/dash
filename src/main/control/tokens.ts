import * as fs from 'fs';
import { callerString, type Caller } from '@main/utils/callers';
import {
  isTokenFor,
  loadOrCreateSecret,
  mintToken,
  writePrivateFile,
} from '@main/utils/secretTokens';
import { controlPaths, type ControlPaths } from './paths';

/** HMACs of one secret: nothing per task is stored, and a session the supervisor
 *  froze keeps a valid token across restarts. Revocation is `dash_access` (scope.ts). */

let paths: ControlPaths | null = null;
let secret: Buffer | null = null;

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

/** The token of a caller of the control API. */
export function tokenFor(caller: Caller): string {
  return mintToken(requireInit().secret, callerString(caller));
}

/** Whether `token` was minted for `caller`. */
export function verify(token: string, caller: Caller): boolean {
  return isTokenFor(requireInit().secret, callerString(caller), token);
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

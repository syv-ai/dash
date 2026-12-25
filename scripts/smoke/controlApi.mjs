// The fixture's control API, called as one of its tasks.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

/** Main's own modules, as the fixture compiled them (after this module loads). */
const { requireMain } = createRequire(import.meta.url)('../instance/mainModules.cjs');

/** A request to the fixture's control API as task `taskId`, its token minted as Dash mints it. */
function requestAs(userData, taskId, endpoint, init) {
  const { initTokens, tokenFor } = requireMain('control/tokens.js');
  const { controlPaths } = requireMain('control/paths.js');
  const { callerString } = requireMain('utils/callers.js');
  initTokens(userData);
  const caller = { kind: 'task', taskId };
  const port = readFileSync(controlPaths(userData).port, 'utf8').trim();
  return fetch(`http://127.0.0.1:${port}${endpoint}`, {
    method: 'POST',
    ...init,
    headers: {
      ...init.headers,
      'x-dash-caller': callerString(caller),
      authorization: `Bearer ${tokenFor(caller)}`,
    },
  });
}

/** A capability called as task `taskId`: `{ status, result }`. */
export async function callAs(userData, taskId, name, input = {}) {
  const res = await requestAs(userData, taskId, '/v1/call', {
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, input }),
  });
  return { status: res.status, result: (await res.json()).result };
}

/** A dashctl command line run as task `taskId` in `cwd`: `{ status, text }`. */
export async function dashctlAs(userData, taskId, cwd, argv) {
  const form = new URLSearchParams([['cwd', cwd], ...argv.map((arg) => ['argv', arg])]);
  const res = await requestAs(userData, taskId, '/v1/cli', {
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  return { status: res.status, text: await res.text() };
}

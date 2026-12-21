import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// Real HTTP path through HookServer: every body is checked against the
// contract after the response, and drift reaches the reporter.
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/dash-hookserver-drift-test' },
  BrowserWindow: { getAllWindows: () => [] },
  Notification: class {
    static isSupported = () => false;
  },
}));
vi.mock('@main/db/client', () => ({ getDb: () => ({}) }));

import { hookServer } from '../HookServer';
import { noopHookPorts } from '../hookPorts';
import { installDriftReporter } from '@main/claudeContract/driftReporter';
import { noteTaskClaudeVersion } from '@main/claudeContract/claudeVersions';
import type { DriftReport } from '@main/claudeContract/types';

let port = 0;
const sent: DriftReport[] = [];
const activity = { ...noopHookPorts().activity };
const post = (endpoint: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}/hook/${endpoint}?ptyId=t1`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
/** The check runs on the next turn of the event loop. */
const settle = () => new Promise((r) => setImmediate(r));

const stop = {
  session_id: 's',
  transcript_path: '/t.jsonl',
  cwd: '/c',
  hook_event_name: 'Stop',
  stop_hook_active: false,
};

describe('HookServer contract drift', () => {
  beforeAll(async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    hookServer.connect({ ...noopHookPorts(), activity });
    port = await hookServer.start();
    noteTaskClaudeVersion('t1', '2.1.332');
  });
  afterAll(() => {
    hookServer.connect(noopHookPorts());
    return hookServer.stop();
  });
  beforeEach(() => {
    sent.length = 0;
    installDriftReporter({ dir: null, send: (r) => (sent.push(r), true) });
  });

  it('reports a new field under the task’s Claude Code version, and still handles the hook', async () => {
    const endTurn = vi.spyOn(activity, 'endTurn');
    const res = await post('stop', { ...stop, brand_new: 'secret' });
    await settle();
    expect(res.status).toBe(200);
    expect(endTurn).toHaveBeenCalled();
    expect(sent).toEqual([
      {
        source: 'hook:Stop',
        kind: 'unexpected-field',
        path: 'brand_new',
        claudeVersion: '2.1.332',
      },
    ]);
  });

  it('reports no drift for a post over the size limit, which it handles without a payload', async () => {
    const res = await post('stop', {
      ...stop,
      last_assistant_message: 'x'.repeat(9 * 1024 * 1024),
    });
    await settle();
    expect(res.status).toBe(200);
    expect(sent).toEqual([]);
  });

  it('reports nothing for a payload that matches', async () => {
    await post('stop', stop);
    await settle();
    expect(sent).toEqual([]);
  });
});

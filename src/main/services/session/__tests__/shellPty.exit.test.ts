import * as os from 'os';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ptyRegistry } from '../PtyRegistry';
import { startCommandPty } from '../shellPty';
import { nodeScript } from './helpers/nodeScript';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');

// Real node-pty under Electron's Node ABI (same as production).

const IDS: string[] = [];

afterEach(() => {
  for (const id of IDS.splice(0)) void ptyRegistry.kill(id);
  void ptyRegistry.killAll();
});

describe('startCommandPty onExit hook', () => {
  it('fires when the process exits on its own', async () => {
    const onExit = vi.fn();
    IDS.push('service:t1:quick');
    await startCommandPty({
      kind: 'service',
      id: 'service:t1:quick',
      ...nodeScript(''),
      cwd: os.tmpdir(),
      cols: 80,
      rows: 24,
      env: {},
      owner: null,
      taskId: 't1',
      featureId: 'ports',
      onExit,
    });
    await vi.waitFor(() => expect(onExit).toHaveBeenCalled(), { timeout: 5000 });
  });

  it('does NOT fire on an explicit kill (callers notify themselves on stop)', async () => {
    const onExit = vi.fn();
    IDS.push('service:t1:long');
    await startCommandPty({
      kind: 'service',
      id: 'service:t1:long',
      ...nodeScript('setTimeout(() => {}, 30_000)'),
      cwd: os.tmpdir(),
      cols: 80,
      rows: 24,
      env: {},
      owner: null,
      taskId: 't1',
      featureId: 'ports',
      onExit,
    });
    await new Promise((r) => setTimeout(r, 300)); // let it start
    void ptyRegistry.kill('service:t1:long');
    await new Promise((r) => setTimeout(r, 500)); // give a stray onExit time to fire
    expect(onExit).not.toHaveBeenCalled();
  });
});

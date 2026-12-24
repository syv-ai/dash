import * as os from 'os';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ptyRegistry } from '../PtyRegistry';
import { startCommandPty, startPty } from '../shellPty';
import { nodeScript } from './helpers/nodeScript';

// No windows under test (utils/__mocks__/broadcast.ts).
vi.mock('@main/utils/broadcast');

// Real node-pty under Electron's Node ABI (same as production).

function fakeSender() {
  return { send: vi.fn(), isDestroyed: () => false };
}

/** Waits until `text` is printed into the PTY's mirror (a real process's start-up time varies with load). */
async function printed(id: string, text: string): Promise<void> {
  await vi.waitFor(
    async () => {
      expect(await ptyRegistry.readText(id, 24)).toContain(text);
    },
    { timeout: 5_000, interval: 25 },
  );
}

const IDS: string[] = [];

/** A service that prints `text` and goes on running. */
function spawnService(id: string, text: string): Promise<unknown> {
  IDS.push(id);
  return startCommandPty({
    kind: 'service',
    id,
    ...nodeScript(`console.log(${JSON.stringify(text)}); setTimeout(() => {}, 5000)`),
    cwd: os.tmpdir(),
    cols: 80,
    rows: 24,
    env: {},
    owner: null,
    taskId: 't1',
    featureId: 'ports',
  });
}

afterEach(() => {
  for (const id of IDS.splice(0)) void ptyRegistry.kill(id);
  void ptyRegistry.killAll();
});

describe('PTY mirror', () => {
  it('output before first attach is in the reattach serializedState', async () => {
    await spawnService('service:t1:web', 'BANNER_MARKER');
    // Let it start and print while nobody is attached.
    await printed('service:t1:web', 'BANNER_MARKER');

    const sender = fakeSender();
    const r = await startPty({
      id: 'service:t1:web',
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      sender: sender as never,
    });
    expect(r.reattached).toBe(true);
    expect(r.serializedState ?? '').toContain('BANNER_MARKER');
  }, 10_000);

  it('a second reattach still carries the content (mirror persists)', async () => {
    await spawnService('service:t1:web2', 'EARLY_MARKER');
    await printed('service:t1:web2', 'EARLY_MARKER');

    await startPty({
      id: 'service:t1:web2',
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      sender: fakeSender() as never,
    });
    const r2 = await startPty({
      id: 'service:t1:web2',
      cwd: '/tmp',
      cols: 80,
      rows: 24,
      sender: fakeSender() as never,
    });
    expect(r2.serializedState ?? '').toContain('EARLY_MARKER');
  }, 10_000);

  it('readPtyText returns the mirror as plain text, null for an unknown PTY', async () => {
    await spawnService('service:t1:text', '\x1b[32mgreen\x1b[0m\nplain');
    await printed('service:t1:text', 'plain');
    expect(await ptyRegistry.readText('service:t1:text', 2)).toBe('green\nplain');
    expect(await ptyRegistry.readText('service:t1:none', 2)).toBeNull();
  }, 10_000);
});

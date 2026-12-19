import { describe, it, expect, beforeEach, vi } from 'vitest';

// A fake BrowserWindow: WizardHost only calls isDestroyed() and webContents.send() on it.
const app = vi.hoisted(() => ({
  window: { isDestroyed: () => false, webContents: { send: (..._a: unknown[]) => {} } },
}));
vi.mock('@main/utils/appWindow', () => ({ mainWindow: () => app.window }));

import { WizardHost } from '../WizardHost';
import type { WizardIo } from '../WizardOrchestrator';
import type { ExitReason } from '@shared/portsWizardProtocol';

/**
 * Start a wizard whose teardown we can drive manually. Captures the host-side
 * `onTeardown` so a test can simulate the wizard exiting with a given reason.
 */
async function startCapturing(
  host: WizardHost,
  opts: { featureId: string; taskId: string; projectId: string },
): Promise<(reason: ExitReason | null) => void> {
  let capturedOnTeardown: ((reason: ExitReason | null) => void) | null = null;
  await host.start({
    ...opts,
    createWizard: (io: WizardIo) => {
      capturedOnTeardown = io.onTeardown;
      return { async start() {}, async teardown() {} };
    },
  });
  return capturedOnTeardown!;
}

describe('WizardHost project snooze', () => {
  let host: WizardHost;
  beforeEach(() => {
    host = new WizardHost();
  });

  it('"Not now" snoozes the whole project, covering sibling tasks', async () => {
    const teardown = await startCapturing(host, {
      featureId: 'ports',
      taskId: 't1',
      projectId: 'p1',
    });
    teardown('not-now');

    // The project is snoozed for every task in it — including siblings the
    // wizard never ran on.
    expect(host.isProjectSnoozed('ports', 'p1')).toBe(true);
    // A different project is unaffected.
    expect(host.isProjectSnoozed('ports', 'p2')).toBe(false);
  });

  it('a clean non-"not-now" exit does not snooze the project', async () => {
    const teardown = await startCapturing(host, {
      featureId: 'ports',
      taskId: 't1',
      projectId: 'p1',
    });
    teardown('not-relevant');
    expect(host.isProjectSnoozed('ports', 'p1')).toBe(false);
  });

  it('renderer reload clears the session snooze (re-offers)', async () => {
    const teardown = await startCapturing(host, {
      featureId: 'ports',
      taskId: 't1',
      projectId: 'p1',
    });
    teardown('not-now');
    expect(host.isProjectSnoozed('ports', 'p1')).toBe(true);

    await host.handleRendererReload();
    expect(host.isProjectSnoozed('ports', 'p1')).toBe(false);
  });
});

describe('WizardHost channel', () => {
  it('carries the ports protocol: show to the renderer, its choice back to the wizard', async () => {
    const host = new WizardHost();
    const sent: unknown[][] = [];
    app.window = {
      isDestroyed: () => false,
      webContents: { send: (...a: unknown[]) => void sent.push(a) },
    };
    let channel: WizardIo['channel'] | null = null;
    await host.start({
      featureId: 'ports',
      taskId: 't1',
      projectId: 'p1',
      createWizard: (io) => {
        channel = io.channel;
        return { async start() {}, async teardown() {} };
      },
    });
    const received: unknown[] = [];
    channel!.onMessage((m) => received.push(m));

    await channel!.send({ type: 'show', screen: 'restarting' });
    const msg = { type: 'show', screen: 'restarting' };
    expect(sent).toEqual([['wizard:show', { featureId: 'ports', taskId: 't1', msg }]]);

    host.routeMessage('ports', 't1', { type: 'choice', screen: 'done', value: 'later' });
    host.routeMessage('ports', 't2', { type: 'exit', reason: 'user' });
    expect(received).toEqual([{ type: 'choice', screen: 'done', value: 'later' }]);
  });

  it('routes a choice made on the first screen, shown while the wizard starts', async () => {
    const host = new WizardHost();
    const sent: unknown[][] = [];
    app.window = {
      isDestroyed: () => false,
      webContents: { send: (...a: unknown[]) => void sent.push(a) },
    };
    const received: unknown[] = [];
    let liveDuringStart = false;
    await host.start({
      featureId: 'ports',
      taskId: 't1',
      projectId: 'p1',
      createWizard: ({ channel }) => ({
        async start() {
          channel.onMessage((m) => received.push(m));
          await channel.send({ type: 'show', screen: 'restarting' });
          liveDuringStart = host.isLive('ports', 't1');
          host.routeMessage('ports', 't1', { type: 'choice', screen: 'done', value: 'later' });
        },
        async teardown() {},
      }),
    });

    const msg = { type: 'show', screen: 'restarting' };
    expect(sent).toEqual([['wizard:show', { featureId: 'ports', taskId: 't1', msg }]]);
    expect(liveDuringStart).toBe(true);
    expect(host.isLive('ports', 't1')).toBe(true);
    expect(received).toEqual([{ type: 'choice', screen: 'done', value: 'later' }]);
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { WizardOrchestrator, type WizardIo } from '../WizardOrchestrator';
import type { PortsChoice } from '@shared/portsWizardProtocol';

class FakeChannel {
  sent: unknown[] = [];
  private messageHandlers = new Set<(m: unknown) => void>();
  private closeHandlers = new Set<() => void>();
  async send(msg: unknown) {
    this.sent.push(msg);
  }
  async close() {}
  receive(msg: unknown) {
    for (const h of this.messageHandlers) h(msg);
  }
  triggerClose() {
    for (const h of this.closeHandlers) h();
  }
  onMessage(cb: (m: unknown) => void) {
    this.messageHandlers.add(cb);
    return () => this.messageHandlers.delete(cb);
  }
  onClose(cb: () => void) {
    this.closeHandlers.add(cb);
    return () => this.closeHandlers.delete(cb);
  }
}

class TestWizard extends WizardOrchestrator {
  choices: PortsChoice[] = [];
  cleanupRuns = 0;

  protected async onStart(): Promise<void> {
    this.onCleanup(() => {
      this.cleanupRuns++;
    });
    await this.show({ type: 'show', screen: 'waiting-ports-json' });
    this.setTimer('test', 60_000, () => {
      void this.exit('error');
    });
  }
  protected async onChoice(msg: PortsChoice): Promise<void> {
    this.choices.push(msg);
    if (msg.value === 'not-now') await this.exit('not-now');
  }
}

let channel: FakeChannel;
let onTeardown: ReturnType<typeof vi.fn>;
let flow: TestWizard;

function makeFlow() {
  channel = new FakeChannel();
  onTeardown = vi.fn();
  flow = new TestWizard('t1', 'p1', { channel, onTeardown } as unknown as WizardIo);
  return flow;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
});

describe('WizardOrchestrator lifecycle', () => {
  it('start shows the first screen without waiting on the view', async () => {
    await makeFlow().start();
    expect(channel.sent).toEqual([{ type: 'show', screen: 'waiting-ports-json' }]);
  });

  it('routes choice messages to onChoice', async () => {
    await makeFlow().start();
    channel.receive({ type: 'choice', screen: 'onboarding', value: 'setup' });
    await flush();
    expect(flow.choices).toHaveLength(1);
  });

  it('exit() shows the exit screen then tears down with the reason', async () => {
    await makeFlow().start();
    channel.receive({ type: 'choice', screen: 'onboarding', value: 'not-now' });
    await vi.advanceTimersByTimeAsync(300); // graceful-shutdown dance
    expect(channel.sent).toContainEqual({
      type: 'show',
      screen: 'exit',
      props: { reason: 'not-now' },
    });
    expect(channel.sent).toContainEqual({ type: 'shutdown' });
    expect(onTeardown).toHaveBeenCalledWith('not-now');
    expect(onTeardown).toHaveBeenCalledTimes(1);
  });

  it('channel close tears down with reason null and clears timers', async () => {
    await makeFlow().start();
    channel.triggerClose();
    await vi.advanceTimersByTimeAsync(300);
    expect(onTeardown).toHaveBeenCalledWith(null);
    expect(flow.cleanupRuns).toBe(1);
    // Timer was cleared: advancing past it must not fire exit('error').
    await vi.advanceTimersByTimeAsync(120_000);
    expect(channel.sent).not.toContainEqual({
      type: 'show',
      screen: 'exit',
      props: { reason: 'error' },
    });
  });

  it('teardown is idempotent', async () => {
    await makeFlow().start();
    channel.triggerClose();
    channel.triggerClose();
    await vi.advanceTimersByTimeAsync(600);
    await flow.teardown();
    expect(onTeardown).toHaveBeenCalledTimes(1);
    expect(flow.cleanupRuns).toBe(1);
  });
});

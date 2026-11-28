import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, unmountAll } from '@renderer/platform/__tests__/helpers/hookHarness';
import type { UsageThresholds } from '@shared/types';

/*
 * The usage-threshold toasts (P7.3 moves them to notifications/thresholds):
 * 'a threshold crossed toasts once until it drops below'.
 */

vi.mock(
  'react',
  async () => (await import('@renderer/platform/__tests__/helpers/hookHarness')).fakeReact,
);

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  const { harnessedStore } = await import('@renderer/platform/__tests__/helpers/hookHarness');
  return {
    warning: vi.fn(),
    useRuntime: harnessedStore(
      createStore(() => ({
        contextUsage: {} as Record<string, { percentage: number }>,
        rateLimits: null as null | {
          fiveHour?: { usedPercentage: number };
          sevenDay?: { usedPercentage: number };
        },
        statusLine: {} as Record<string, unknown>,
      })),
    ),
  };
});

vi.mock('@renderer/state/runtime/runtimeStore', () => ({ useRuntime: s.useRuntime }));
vi.mock('@renderer/platform/toast', () => ({ toast: { warning: s.warning } }));

const { useThresholdAlerts } = await import('../useThresholdAlerts');

const thresholds = (over: Partial<UsageThresholds> = {}): UsageThresholds =>
  ({
    contextPercentage: 80,
    fiveHourPercentage: 90,
    sevenDayPercentage: 95,
    ...over,
  }) as UsageThresholds;

const names = { t1: 'Alpha', t2: 'Beta' };
const ctx = (pcts: Record<string, number>) =>
  s.useRuntime.setState({
    contextUsage: Object.fromEntries(Object.entries(pcts).map(([k, p]) => [k, { percentage: p }])),
  });
const toasts = () => s.warning.mock.calls.map(([label, o]) => [label, (o as { key: string }).key]);
const mount = (t = thresholds(), n: Record<string, string> = names) =>
  renderHook(
    (p: { t: UsageThresholds; n: Record<string, string> }) => useThresholdAlerts(p.t, p.n),
    {
      t,
      n,
    },
  );

beforeEach(() => {
  s.warning.mockClear();
  s.useRuntime.setState({ contextUsage: {}, rateLimits: null, statusLine: {} });
});
afterEach(() => unmountAll());

describe('useThresholdAlerts: context window', () => {
  it('a threshold crossed toasts once, named for the task', () => {
    mount();
    ctx({ t1: 79 });
    ctx({ t1: 80.4 });
    ctx({ t1: 95 });
    expect(toasts()).toEqual([['Alpha: Context window at 80%', 'threshold:t1:context']]);
  });

  it('toasts again only after dropping below 90% of the threshold', () => {
    mount();
    ctx({ t1: 85 });
    ctx({ t1: 73 }); // above 72 (90% of 80): still armed off
    ctx({ t1: 85 });
    expect(s.warning).toHaveBeenCalledTimes(1);
    ctx({ t1: 71 });
    ctx({ t1: 81 });
    expect(s.warning).toHaveBeenCalledTimes(2);
  });

  it('each session counts on its own', () => {
    mount();
    ctx({ t1: 90, t2: 90 });
    expect(toasts().map(([l]) => l)).toEqual([
      'Alpha: Context window at 90%',
      'Beta: Context window at 90%',
    ]);
  });

  it('a session with no task name waits, and fires once the name is known', () => {
    const h = mount(thresholds(), {});
    ctx({ t1: 90 });
    expect(s.warning).not.toHaveBeenCalled();
    h.rerender({ t: thresholds(), n: names });
    expect(toasts()).toEqual([['Alpha: Context window at 90%', 'threshold:t1:context']]);
  });

  it('a session that goes away forgets it fired, so a new one at the same id fires', () => {
    mount();
    ctx({ t1: 90 });
    ctx({});
    ctx({ t1: 90 });
    expect(s.warning).toHaveBeenCalledTimes(2);
  });

  it('an off (null) or zero threshold never fires', () => {
    mount(thresholds({ contextPercentage: null as never }));
    ctx({ t1: 100 });
    unmountAll();
    mount(thresholds({ contextPercentage: 0 }));
    ctx({ t2: 100 });
    expect(s.warning).not.toHaveBeenCalled();
  });

  it('checks what is there at mount', () => {
    ctx({ t1: 90 });
    mount();
    expect(s.warning).toHaveBeenCalledTimes(1);
  });

  it("a store change that isn't usage does not re-check", () => {
    mount();
    ctx({ t1: 90 });
    s.warning.mockClear();
    s.useRuntime.setState({ statusLine: { t1: {} } });
    expect(s.warning).not.toHaveBeenCalled();
  });

  it('unmount stops listening', () => {
    const h = mount();
    h.unmount();
    ctx({ t1: 90 });
    expect(s.warning).not.toHaveBeenCalled();
  });
});

describe('useThresholdAlerts: account limits', () => {
  it('the 5-hour and 7-day limits toast once each, account-wide', () => {
    mount();
    s.useRuntime.setState({
      rateLimits: { fiveHour: { usedPercentage: 91.6 }, sevenDay: { usedPercentage: 96 } },
    });
    s.useRuntime.setState({
      rateLimits: { fiveHour: { usedPercentage: 93 }, sevenDay: { usedPercentage: 97 } },
    });
    expect(toasts()).toEqual([
      ['5-hour rate limit at 92%', 'threshold:global:fiveHour'],
      ['7-day rate limit at 96%', 'threshold:global:sevenDay'],
    ]);
  });

  it('a limit that fired is kept through session churn', () => {
    mount();
    s.useRuntime.setState({ rateLimits: { fiveHour: { usedPercentage: 95 } } });
    ctx({ t1: 10 });
    ctx({});
    expect(s.warning).toHaveBeenCalledTimes(1);
  });

  it('Today: a threshold change keeps what already fired (the fired set outlives the effect)', () => {
    const h = mount();
    s.useRuntime.setState({ rateLimits: { fiveHour: { usedPercentage: 95 } } });
    h.rerender({ t: thresholds({ fiveHourPercentage: 92 }), n: names });
    expect(s.warning).toHaveBeenCalledTimes(1);
  });
});

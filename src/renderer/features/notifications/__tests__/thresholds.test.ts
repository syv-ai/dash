import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountReading } from '@shared/rateLimits';
import type { useSettings } from '@renderer/state/settings';

type UsageThresholds = ReturnType<typeof useSettings.getState>['usageThresholds'];

/*
 * The usage-threshold toasts (notifications/thresholds): 'a threshold
 * crossed toasts once until it drops below'. Thresholds come from settings,
 * task names from the projects store.
 */

const s = await vi.hoisted(async () => {
  const { createStore } = await import('zustand/vanilla');
  return {
    warning: vi.fn(),
    useRuntime: createStore(() => ({
      contextUsage: {} as Record<string, { percentage: number }>,
      limitReadings: {} as Record<string, AccountReading>,
      statusLine: {} as Record<string, unknown>,
    })),
    useAccounts: createStore(() => ({ accounts: [] as { id: string; name: string }[] })),
    useSettings: createStore(() => ({ usageThresholds: {} as UsageThresholds })),
    useProjects: createStore(() => ({
      tasksByProject: {} as Record<string, Array<{ id: string; name: string }>>,
      orchestrator: null as null | { task: { id: string; name: string } },
    })),
  };
});

vi.mock('@renderer/state/runtime', () => ({ useRuntime: s.useRuntime }));
vi.mock('@renderer/state/accounts', () => ({ useAccounts: s.useAccounts }));
vi.mock('@renderer/state/settings', () => ({ useSettings: s.useSettings }));
vi.mock('@renderer/state/projects', async (actual) => ({
  ...(await actual<typeof import('@renderer/state/projects')>()),
  useProjects: s.useProjects,
}));
vi.mock('@renderer/platform/toast', () => ({ toast: { warning: s.warning } }));

const { alertThresholds } = await import('../thresholds');

const thresholds = (over: Partial<UsageThresholds> = {}): UsageThresholds =>
  ({
    contextPercentage: 80,
    fiveHourPercentage: 90,
    sevenDayPercentage: 95,
    ...over,
  }) as UsageThresholds;

const DEFAULT = { id: 'default', name: 'Default' };
const WORK = { id: 'work', name: 'Work' };
const names = { t1: 'Alpha', t2: 'Beta' };
const ctx = (pcts: Record<string, number>) =>
  s.useRuntime.setState({
    contextUsage: Object.fromEntries(Object.entries(pcts).map(([k, p]) => [k, { percentage: p }])),
  });
const toasts = () => s.warning.mock.calls.map(([label, o]) => [label, (o as { key: string }).key]);
const setNames = (n: Record<string, string>) =>
  s.useProjects.setState({
    tasksByProject: { p1: Object.entries(n).map(([id, name]) => ({ id, name })) },
  });

const stops: Array<() => void> = [];
const unmountAll = () => stops.splice(0).forEach((stop) => stop());
function mount(t = thresholds(), n: Record<string, string> = names) {
  s.useSettings.setState({ usageThresholds: t });
  setNames(n);
  const stop = alertThresholds();
  stops.push(stop);
  return {
    unmount: stop,
    rerender: (p: { t: UsageThresholds; n: Record<string, string> }) => {
      s.useSettings.setState({ usageThresholds: p.t });
      setNames(p.n);
    },
  };
}

beforeEach(() => {
  s.warning.mockClear();
  s.useRuntime.setState({ contextUsage: {}, limitReadings: {}, statusLine: {} });
  s.useAccounts.setState({ accounts: [DEFAULT] });
});
afterEach(() => unmountAll());

describe('alertThresholds: context window', () => {
  it('a threshold crossed toasts once, named for the task', () => {
    mount();
    ctx({ t1: 79 });
    ctx({ t1: 80.4 });
    ctx({ t1: 95 });
    expect(toasts()).toEqual([['Alpha: Context at 80%', 'threshold:t1:context']]);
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
    expect(toasts().map(([l]) => l)).toEqual(['Alpha: Context at 90%', 'Beta: Context at 90%']);
  });

  it('a session with no task name waits, and fires once the name is known', () => {
    const h = mount(thresholds(), {});
    ctx({ t1: 90 });
    expect(s.warning).not.toHaveBeenCalled();
    h.rerender({ t: thresholds(), n: names });
    expect(toasts()).toEqual([['Alpha: Context at 90%', 'threshold:t1:context']]);
  });

  it("names the orchestrator's session, which no project list holds", () => {
    mount();
    s.useProjects.setState({ orchestrator: { task: { id: 'o', name: 'Orchestrator' } } });
    ctx({ o: 90 });
    expect(toasts()).toEqual([['Orchestrator: Context at 90%', 'threshold:o:context']]);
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

  it('checks what is there at boot', () => {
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

  it('teardown stops listening', () => {
    const h = mount();
    h.unmount();
    ctx({ t1: 90 });
    expect(s.warning).not.toHaveBeenCalled();
  });
});

describe('alertThresholds: account limits', () => {
  const held: Record<string, AccountReading> = {};
  beforeEach(() => {
    for (const id of Object.keys(held)) delete held[id];
  });
  /** One account's reading comes in, the others' as they were. */
  const read = (pcts: { five?: number; week?: number }, id = 'default', login = 0) => {
    const at = (usedPercentage: number) => ({ usedPercentage, resetsAt: 0 });
    held[id] = {
      limits: {
        ...(pcts.five === undefined ? {} : { fiveHour: at(pcts.five) }),
        ...(pcts.week === undefined ? {} : { sevenDay: at(pcts.week) }),
      },
      heardAt: 1,
      login,
    };
    s.useRuntime.setState({ limitReadings: { ...held } });
  };
  const labels = () => toasts().map(([label]) => label);

  it('the 5-hour and 7-day limits toast once each, and name no account with one', () => {
    mount();
    read({ five: 91.6, week: 96 });
    read({ five: 93, week: 97 });
    expect(toasts()).toEqual([
      ['5-hour rate limit at 92%', 'threshold:login:0:fiveHour'],
      ['7-day rate limit at 96%', 'threshold:login:0:sevenDay'],
    ]);
  });

  it('a limit that fired is kept through session churn', () => {
    mount();
    read({ five: 95 });
    ctx({ t1: 10 });
    ctx({});
    expect(s.warning).toHaveBeenCalledTimes(1);
  });

  it('a threshold change keeps what already fired', () => {
    const h = mount();
    read({ five: 95 });
    h.rerender({ t: thresholds({ fiveHourPercentage: 92 }), n: names });
    expect(s.warning).toHaveBeenCalledTimes(1);
  });

  it("each account's are its own, and name it: one's reset or report repeats none of another's", () => {
    s.useAccounts.setState({ accounts: [DEFAULT, WORK] });
    mount();
    read({ week: 96 });
    read({ week: 97 }, 'work', 1);
    expect(labels()).toEqual([
      'Main account: 7-day rate limit at 96%',
      'Work: 7-day rate limit at 97%',
    ]);
    read({ week: 2 }, 'work', 1);
    read({ week: 98 });
    expect(s.warning).toHaveBeenCalledTimes(2);
    read({ week: 99 }, 'work', 1);
    expect(labels()[2]).toBe('Work: 7-day rate limit at 99%');
    expect(s.warning).toHaveBeenCalledTimes(3);
  });

  it('two accounts on one login fire once, naming both', () => {
    s.useAccounts.setState({ accounts: [DEFAULT, WORK] });
    mount();
    const both = {
      limits: { sevenDay: { usedPercentage: 96, resetsAt: 0 } },
      heardAt: 1,
      login: 0,
    };
    s.useRuntime.setState({ limitReadings: { default: both, work: both } });
    expect(labels()).toEqual(['Main account and Work: 7-day rate limit at 96%']);
  });

  it("another login's figures fire on their own, and going back repeats nothing", () => {
    mount();
    read({ week: 96 });
    read({ week: 97 }, 'default', 1);
    expect(s.warning).toHaveBeenCalledTimes(2);
    read({ week: 96 });
    expect(s.warning).toHaveBeenCalledTimes(2);
  });

  it('wait until the accounts are read, as they may have to be named', () => {
    s.useAccounts.setState({ accounts: [] });
    mount();
    read({ week: 96 }, 'work');
    expect(s.warning).not.toHaveBeenCalled();
    s.useAccounts.setState({ accounts: [DEFAULT, WORK] });
    expect(labels()).toEqual(['Work: 7-day rate limit at 96%']);
  });
});

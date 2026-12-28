import { expect, it } from 'vitest';
import { readStatsCache, readUsageReport } from '../usageStats';

// What `claude -p /usage` prints (2.1.358), with invented figures.
const REPORT = `You are currently using your subscription to power your Claude Code usage

Current week (all models): 12% used · day 6 of 7 · resets Dec 28 at 11am (Europe/Copenhagen)

What's contributing to your usage?
Approximate · sessions on this machine only · shares overlap

Last 24h · 9,360 requests · 1 session
  90%  Start fresh when you switch tasks · run /clear
  21%  Ask Bash for less · up to 12k tokens, 113 times
  8%  Check which model "general-purpose" subagents use
  Top subagents: general-purpose 81%, dash 1%

Last 7d · 59259 requests · 235 sessions
  Top skills: /code-review 3%
`;

it('reads what usage went to, a period each', () => {
  const { periods, drift } = readUsageReport(REPORT);
  expect(drift).toEqual([]);
  expect(periods).toEqual([
    {
      name: 'Last 24h',
      requests: 9360,
      sessions: 1,
      drivers: [
        { share: 90, advice: 'Start fresh when you switch tasks', detail: 'run /clear' },
        { share: 21, advice: 'Ask Bash for less', detail: 'up to 12k tokens, 113 times' },
        { share: 8, advice: 'Check which model "general-purpose" subagents use', detail: null },
      ],
      tops: [{ label: 'Top subagents', names: 'general-purpose 81%, dash 1%' }],
    },
    {
      name: 'Last 7d',
      requests: 59259,
      sessions: 235,
      drivers: [],
      tops: [{ label: 'Top skills', names: '/code-review 3%' }],
    },
  ]);
});

it('has none, and nothing amiss, where Claude Code says nothing of it', () => {
  expect(readUsageReport('Total cost: $0.00')).toEqual({ periods: [], drift: [] });
});

it('reports periods it can no longer read', () => {
  const changed = REPORT.replace(/^Last /gm, 'Past ');
  expect(readUsageReport(changed).drift).toHaveLength(1);
});

it('takes no stats cache of another shape', () => {
  const { cache, drift } = readStatsCache({ lastComputedDate: '2026-12-26', days: [] });
  expect(cache).toBeNull();
  expect(drift.map(({ path }) => path)).toContain('dailyActivity');
});

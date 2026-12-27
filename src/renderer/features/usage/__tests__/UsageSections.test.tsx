// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import type { UsageHistory, UsagePeriod } from '@shared/usageHistory';
import { makeElectronApiMock } from '@renderer/platform/__tests__/helpers/electronApiMock';
import { ActivitySection } from '../ActivitySection';
import { DriversSection } from '../DriversSection';

const answer = (channel: string, data: unknown) => {
  window.electronAPI = makeElectronApiMock({
    [channel]: async () => ({ success: true, data }),
  }) as never;
};
const drawn = (section: React.ReactElement) => act(async () => void render(section));

it('says what an account did in all, and in a row', async () => {
  const history: UsageHistory = {
    days: [
      { date: '2026-12-24', messages: 40, sessions: 2 },
      { date: '2026-12-26', messages: 1200, sessions: 1 },
      { date: '2026-12-27', messages: 3, sessions: 0 },
    ],
    sessions: 1575,
    tokens: { input: 1000, output: 2000, cacheRead: 5000, cacheWrite: 2000 },
    topModel: 'claude-opus-5-6',
  };
  answer('usage:readHistory', history);
  await drawn(<ActivitySection accountId="a" now={new Date(2026, 11, 27, 9).getTime()} />);
  const figures = [...document.querySelectorAll('dl > div')].map((el) =>
    [...el.children].map((part) => part.textContent),
  );
  expect(figures).toEqual([
    ['Sessions', '1,575', 'mostly Opus 5.6'],
    ['Tokens', '10k', '1k in, 2k out, the rest cache'],
    ['Streak', '2 days', 'longest 2 days'],
    ['Busiest day', '26 Dec 2026', '1,200 messages'],
  ]);
  expect(screen.getByText('3 active days since 24 Dec 2026')).toBeTruthy();
});

const period = (name: string, advice: string): UsagePeriod => ({
  name,
  requests: 9360,
  sessions: 2,
  drivers: [{ share: 90, advice, detail: 'run /clear' }],
  tops: [{ label: 'Top skills', names: '/code-review 3%' }],
});

it('says what usage went to, for the period picked', async () => {
  answer('usage:readDrivers', [period('Last 24h', 'Start fresh'), period('Last 7d', 'Compact')]);
  await drawn(<DriversSection accountId="b" />);
  expect(screen.getByText('Start fresh')).toBeTruthy();
  await act(async () => void fireEvent.click(screen.getByRole('radio', { name: 'Last 7d' })));
  expect(screen.getByText('Compact')).toBeTruthy();
  expect(screen.queryByText('Start fresh')).toBeNull();
});

it('leaves the drivers out where Claude Code names none', async () => {
  answer('usage:readDrivers', []);
  await drawn(<DriversSection accountId="c" />);
  expect(document.body.textContent).toBe('');
});

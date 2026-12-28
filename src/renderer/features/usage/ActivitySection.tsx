import { useState } from 'react';
import { dateOf, streaksIn, type DayActivity, type UsageHistory } from '@shared/usageHistory';
import { formatTokens } from '@renderer/lib';
import { useResource } from '@renderer/platform';
import { FormSection } from '@renderer/ui/blocks';
import { ActivityCalendar } from '@renderer/ui/components';
import { modelName } from './modelName';
import { usageHistory } from './resources';

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
/** `1,200 messages`: a year's counts go into the thousands. */
const counted = (n: number, word: string) =>
  `${n.toLocaleString('en')} ${n === 1 ? word : `${word}s`}`;
const dayName = (date: string) => DAY.format(new Date(`${date}T00:00`));

/** What the account did with Claude Code: a square per day, and what it comes to. */
export function ActivitySection({
  accountId,
  accountName,
  now,
}: {
  accountId: string;
  /** Where there are several. */
  accountName?: string;
  now: number;
}) {
  const { data, error } = useResource(usageHistory, accountId);
  return (
    <FormSection
      title={`Activity${accountName ? ` on ${accountName}` : ''}`}
      hint="Every Claude Code session on this machine, in Dash or not. The more messages in a day, the stronger its square."
    >
      {data ? (
        <Activity history={data} today={dateOf(now)} />
      ) : (
        <p className="type-caption py-1">{error ? 'It could not be read.' : 'Counting…'}</p>
      )}
    </FormSection>
  );
}

function Activity({ history, today }: { history: UsageHistory; today: string }) {
  const { days, sessions, tokens, topModel } = history;
  const [hovered, setHovered] = useState<string | null>(null);
  const streaks = streaksIn(days, today);
  const busiest = days.reduce<DayActivity | null>(
    (most, day) => (day.messages > (most?.messages ?? 0) ? day : most),
    null,
  );
  const total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
  const summary = days[0]
    ? `${counted(days.length, 'active day')} since ${dayName(days[0].date)}`
    : 'No sessions yet';
  return (
    <div className="flex flex-col gap-4 py-1">
      <div className="flex flex-col gap-2">
        <ActivityCalendar
          aria-label={summary}
          days={days.map(({ date, messages }) => ({ date, count: messages }))}
          today={today}
          onHover={setHovered}
        />
        <p className="type-caption">{hovered ? wordsOf(days, hovered) : summary}</p>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <Figure
          label="Sessions"
          value={sessions.toLocaleString('en')}
          detail={topModel && `mostly ${modelName(topModel)}`}
        />
        <Figure
          label="Tokens"
          value={formatTokens(total)}
          detail={`${formatTokens(tokens.input)} in, ${formatTokens(tokens.output)} out, the rest cache`}
        />
        <Figure
          label="Streak"
          value={counted(streaks.current, 'day')}
          detail={`longest ${counted(streaks.longest, 'day')}`}
        />
        <Figure
          label="Busiest day"
          value={busiest ? dayName(busiest.date) : 'None'}
          detail={busiest && counted(busiest.messages, 'message')}
        />
      </dl>
    </div>
  );
}

function wordsOf(days: readonly DayActivity[], date: string): string {
  const day = days.find((d) => d.date === date);
  const said = day
    ? `${counted(day.messages, 'message')}, ${counted(day.sessions, 'session')} begun`
    : 'nothing';
  return `${dayName(date)}: ${said}`;
}

function Figure({ label, value, detail }: { label: string; value: string; detail: string | null }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="type-caption">{label}</dt>
      <dd className="type-heading">{value}</dd>
      {detail && <dd className="type-caption">{detail}</dd>}
    </div>
  );
}

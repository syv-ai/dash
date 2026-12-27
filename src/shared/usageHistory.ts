/** What an account did with Claude Code on this machine, by day, and what its usage went to. */

export interface TokenSplit {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** A day's messages, and how many sessions began on it. `date` is local, `YYYY-MM-DD`. */
export interface DayActivity {
  date: string;
  messages: number;
  sessions: number;
}

export interface UsageHistory {
  /** The days with a message, oldest first. */
  days: DayActivity[];
  sessions: number;
  tokens: TokenSplit;
  /** The model id most tokens were written and read with, the cache aside; null for none. */
  topModel: string | null;
}

/** One thing usage went to: its share of it, and what Claude Code says to do. Shares overlap. */
export interface UsageDriver {
  share: number;
  advice: string;
  detail: string | null;
}

export interface UsagePeriod {
  /** `Last 24h`. */
  name: string;
  requests: number;
  sessions: number;
  drivers: UsageDriver[];
  /** `Top subagents`, and each one with its share, as Claude Code writes them. */
  tops: { label: string; names: string }[];
}

/** The local date of a time, as the days are named. */
export function dateOf(time: number | Date): string {
  const at = new Date(time);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

/** The date `by` days on from `date`; by the calendar, as a day may have 23 hours. */
export function addDays(date: string, by: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  return dateOf(new Date(y, m - 1, d + by));
}

/** How many days in a row had a message: the most ever, and up to today, which may still be without one. */
export function streaksIn(
  days: readonly DayActivity[],
  today: string,
): { longest: number; current: number } {
  let longest = 0;
  let run = 0;
  let last = '';
  for (const { date } of days) {
    run = last && addDays(last, 1) === date ? run + 1 : 1;
    longest = Math.max(longest, run);
    last = date;
  }
  const isGoingOn = last === today || (last !== '' && addDays(last, 1) === today);
  return { longest, current: isGoingOn ? run : 0 };
}

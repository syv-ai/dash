import { z } from 'zod';
import type { UsageDriver, UsagePeriod } from '@shared/usageHistory';
import { checkShape } from './check';
import type { DriftFinding } from './types';

const count = z.number();

/**
 * What Claude Code keeps of its own stats (`stats-cache.json`), the parts Dash
 * reads: whole days only, up to `lastComputedDate`. It holds what transcripts
 * since removed said, and is written only as Claude Code's Stats are opened.
 */
const statsCacheSchema = z.looseObject({
  lastComputedDate: z.string().regex(/^\d{4}-\d\d-\d\d$/),
  dailyActivity: z.array(
    z.looseObject({ date: z.string(), messageCount: count, sessionCount: count }),
  ),
  modelUsage: z.record(
    z.string(),
    z.looseObject({
      inputTokens: count,
      outputTokens: count,
      cacheReadInputTokens: count,
      cacheCreationInputTokens: count,
    }),
  ),
  totalSessions: count,
});

export type StatsCache = z.infer<typeof statsCacheSchema>;

/** The stats cache as Dash reads it; null, with what is wrong, for one it can't. */
export function readStatsCache(raw: unknown): { cache: StatsCache | null; drift: DriftFinding[] } {
  const { data } = statsCacheSchema.safeParse(raw);
  return { cache: data ?? null, drift: checkShape(statsCacheSchema, raw) };
}

/** `Last 24h · 9360 requests · 55 sessions`. */
const PERIOD = /^(Last \S+) · ([\d,.]+) requests? · ([\d,.]+) sessions?$/;
/** `  90%  Start fresh when you switch tasks · run /clear`. */
const DRIVER = /^\s+(\d+)%\s+(\S.*)$/;
/** `  Top subagents: general-purpose 81%, dash 1%`. */
const TOP = /^\s+(Top [^:]+): (.+)$/;
/** Heads the part about what usage went to; without it there is none, as for an API key. */
const DRIVERS_HEAD = /^What's contributing to your .*usage\?$/m;

const whole = (text: string) => Number(text.replace(/\D/g, ''));

/** What `claude -p /usage` prints of what usage went to, a period each. */
export function readUsageReport(text: string): { periods: UsagePeriod[]; drift: DriftFinding[] } {
  const periods: UsagePeriod[] = [];
  for (const line of text.split('\n')) {
    const period = PERIOD.exec(line);
    if (period) {
      const [, name = '', requests = '', sessions = ''] = period;
      periods.push({
        name,
        requests: whole(requests),
        sessions: whole(sessions),
        drivers: [],
        tops: [],
      });
      continue;
    }
    const last = periods.at(-1);
    const driver = last && readDriver(line);
    if (driver) last.drivers.push(driver);
    const [, label, names] = TOP.exec(line) ?? [];
    if (last && label && names) last.tops.push({ label, names });
  }
  const isUnread = DRIVERS_HEAD.test(text) && periods.length === 0;
  return { periods, drift: isUnread ? [{ kind: 'wrong-type', path: 'periods' }] : [] };
}

function readDriver(line: string): UsageDriver | null {
  const [, share, words = ''] = DRIVER.exec(line) ?? [];
  const [advice = '', ...detail] = words.split(' · ');
  return share ? { share: Number(share), advice, detail: detail.join(' · ') || null } : null;
}
